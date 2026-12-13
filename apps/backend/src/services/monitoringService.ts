import { monitoringRepository, MonitoringScheduleRecord } from '../db/repositories/monitoringRepository.js';
import { targetAccountRepository } from '../db/repositories/targetAccountRepository.js';
import { atsJobProber } from './atsJobProber.js';
import { probeDomainDns } from './dnsDetector.js';

export interface MonitoringRunResult {
  schedulesChecked: number;
  accountsUpdated: number;
  newSignalsDetected: number;
  alerts: Array<{
    accountId: string;
    accountName: string;
    domain: string;
    alertType: 'NEW_JOB_OPENING' | 'TECH_CHANGE' | 'SCORE_INCREASE';
    details: string;
  }>;
}

export class MonitoringService {
  private timer: NodeJS.Timeout | null = null;
  private isRunning: boolean = false;

  public async runDueChecks(workspaceId?: string): Promise<MonitoringRunResult> {
    if (this.isRunning) {
      console.log('[MonitoringService] Check run already in progress, skipping duplicate.');
      return { schedulesChecked: 0, accountsUpdated: 0, newSignalsDetected: 0, alerts: [] };
    }

    this.isRunning = true;
    const result: MonitoringRunResult = {
      schedulesChecked: 0,
      accountsUpdated: 0,
      newSignalsDetected: 0,
      alerts: [],
    };

    try {
      const dueSchedules = await monitoringRepository.getDueSchedules(workspaceId);
      result.schedulesChecked = dueSchedules.length;
      console.log(`[MonitoringService] Found ${dueSchedules.length} due monitoring schedules.`);

      for (const schedule of dueSchedules) {
        try {
          const account = await targetAccountRepository.getAccountById(schedule.account_id);
          if (!account) {
            console.warn(`[MonitoringService] Account ${schedule.account_id} not found, skipping.`);
            continue;
          }

          const domain = account.domain;
          const accountName = account.name;

          // 1. Re-probe active job postings from public ATS
          const freshJobs = await atsJobProber.probeCompanyJobs(domain, accountName);
          const previousJobs = account.job_postings || [];

          // Compare for new positions
          const existingJobTitles = new Set(previousJobs.map((j: any) => (j.title || '').toLowerCase()));
          const brandNewJobs = freshJobs.filter((j) => !existingJobTitles.has(j.title.toLowerCase()));

          if (brandNewJobs.length > 0 && schedule.alert_on_new_jobs) {
            result.newSignalsDetected += brandNewJobs.length;
            const topJob = brandNewJobs[0];
            result.alerts.push({
              accountId: account.id,
              accountName,
              domain,
              alertType: 'NEW_JOB_OPENING',
              details: `New open role: ${topJob.title} (${topJob.matchedKeywords.join(', ') || 'Engineering'})`,
            });
            console.log(`[MonitoringAlert] New job detected at ${accountName}: ${topJob.title}`);
          }

          // 2. Re-probe DNS records for new mail/infrastructure
          const freshDns = await probeDomainDns(domain);
          const previousTechNames = new Set(
            (account.technographics || []).map((t: any) => (t.technology_name || t.name || '').toLowerCase())
          );
          const newDnsTech = freshDns.filter((t) => !previousTechNames.has(t.name.toLowerCase()));

          if (newDnsTech.length > 0 && schedule.alert_on_tech_change) {
            result.newSignalsDetected += newDnsTech.length;
            result.alerts.push({
              accountId: account.id,
              accountName,
              domain,
              alertType: 'TECH_CHANGE',
              details: `New technology observed via DNS: ${newDnsTech.map((t) => t.name).join(', ')}`,
            });
          }

          // 3. Update account record if new signals or score recalculation
          if (brandNewJobs.length > 0 || newDnsTech.length > 0) {
            // Bump intent score slightly for active new signals
            const updatedIntentScore = Math.min(100, (account.intent_score || 70) + (brandNewJobs.length * 5));
            const updatedPriorityScore = Math.round((account.fit_score * 0.4) + (updatedIntentScore * 0.6));

            await targetAccountRepository.upsertAccount({
              ...account,
              intent_score: updatedIntentScore,
              priority_score: updatedPriorityScore,
              job_postings: [...freshJobs, ...previousJobs].slice(0, 10),
            });
            result.accountsUpdated++;
          }

          // 4. Mark schedule as run
          await monitoringRepository.recordScheduleRun(schedule.id, schedule.frequency);
        } catch (scheduleErr: any) {
          console.warn(`[MonitoringService] Error checking schedule ${schedule.id}:`, scheduleErr.message);
        }
      }
    } catch (err: any) {
      console.error('[MonitoringService] Global check error:', err.message);
    } finally {
      this.isRunning = false;
    }

    return result;
  }

  public startBackgroundWorker(intervalMinutes: number = 60) {
    if (this.timer) return;
    const intervalMs = intervalMinutes * 60 * 1000;
    console.log(`[MonitoringService] Background worker active. Interval: ${intervalMinutes} minutes.`);

    // Run first check after a brief 10 second delay
    setTimeout(() => {
      this.runDueChecks().catch((err) => console.error('[MonitoringService] Initial run error:', err));
    }, 10000);

    this.timer = setInterval(() => {
      this.runDueChecks().catch((err) => console.error('[MonitoringService] Scheduled run error:', err));
    }, intervalMs);
  }

  public stopBackgroundWorker() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

export const monitoringService = new MonitoringService();
