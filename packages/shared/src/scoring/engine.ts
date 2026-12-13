import { Company } from '../types/company.js';
import { ContactPerson } from '../types/contact.js';
import { TechObservation } from '../types/technographics.js';
import { SignalItem, SignalType } from '../types/signals.js';
import { ICPProfile, ScoreDetail } from '../types/scores.js';

interface SignalDecayConfig {
  weight: number;
  halfLifeDays: number;
}

const SIGNAL_DECAY_MAP: Record<SignalType, SignalDecayConfig> = {
  HIRING: { weight: 25, halfLifeDays: 30 },
  FUNDING: { weight: 20, halfLifeDays: 90 },
  LEADERSHIP_CHANGE: { weight: 20, halfLifeDays: 60 },
  TECH_CHANGE: { weight: 18, halfLifeDays: 90 },
  PRODUCT_LAUNCH: { weight: 12, halfLifeDays: 45 },
  EXPANSION: { weight: 15, halfLifeDays: 60 },
  CHALLENGE_OR_PAIN: { weight: 20, halfLifeDays: 60 },
  PARTNERSHIP: { weight: 10, halfLifeDays: 60 },
  GENERAL_NEWS: { weight: 5, halfLifeDays: 30 },
};

export function calculateDossierScores(
  company: Company,
  contacts: ContactPerson[],
  techs: TechObservation[],
  signals: SignalItem[],
  icp: ICPProfile,
  nowIso: string = new Date().toISOString()
): ScoreDetail {
  const now = new Date(nowIso).getTime();

  // 1. CALCULATE ICP FIT SCORE (0 - 100)
  const fitNotes: string[] = [];
  let industryFit = 50;
  if (icp.targetIndustries.length > 0 && company.industry) {
    const matched = icp.targetIndustries.some((ind) =>
      company.industry!.toLowerCase().includes(ind.toLowerCase())
    );
    industryFit = matched ? 95 : 20;
    fitNotes.push(matched ? `Industry matched: ${company.industry}` : `Industry (${company.industry}) is outside primary targets`);
  } else {
    fitNotes.push(`Industry defaulted to general alignment (${company.industry || 'Unknown'})`);
  }

  let sizeFit = 60;
  if (company.employeeRange) {
    const matchedSize = icp.targetEmployeeRange.some((range) =>
      company.employeeRange!.includes(range)
    );
    sizeFit = matchedSize ? 90 : 40;
    fitNotes.push(matchedSize ? `Employee range matches target: ${company.employeeRange}` : `Size is ${company.employeeRange}`);
  }

  // Tech compatibility
  let techFit = 70;
  const observedTechNames = techs.map((t) => t.name.toLowerCase());
  if (icp.requiredTechnologies.length > 0) {
    const matchedReq = icp.requiredTechnologies.filter((t) =>
      observedTechNames.some((ot) => ot.includes(t.toLowerCase()))
    );
    techFit = (matchedReq.length / icp.requiredTechnologies.length) * 100;
    fitNotes.push(`Required stack match: ${matchedReq.length}/${icp.requiredTechnologies.length}`);
  }
  if (icp.negativeTechnologies.length > 0) {
    const negMatched = icp.negativeTechnologies.filter((t) =>
      observedTechNames.some((ot) => ot.includes(t.toLowerCase()))
    );
    if (negMatched.length > 0) {
      techFit = Math.max(0, techFit - 30);
      fitNotes.push(`Warning: negative tech detected (${negMatched.join(', ')})`);
    }
  }

  // Key Decision Maker Role presence
  let roleFit = 40;
  const foundTitles = contacts.map((c) => c.title.toLowerCase());
  const matchedRoles = icp.targetRoles.filter((targetRole) =>
    foundTitles.some((title) => title.includes(targetRole.toLowerCase()))
  );
  if (matchedRoles.length > 0) {
    roleFit = Math.min(100, 50 + matchedRoles.length * 20);
    fitNotes.push(`Found key decision maker role(s): ${matchedRoles.join(', ')}`);
  } else if (contacts.length > 0) {
    roleFit = 55;
    fitNotes.push(`Contacts discovered, but direct ICP target role match pending`);
  }

  const icpFitScore = Math.round(
    industryFit * 0.35 + sizeFit * 0.25 + techFit * 0.2 + roleFit * 0.2
  );

  // 2. CALCULATE BUYING INTENT SCORE WITH HALF-LIFE TIME DECAY
  let totalDecayedPoints = 0;
  const intentNotes: string[] = [];
  const topSignals: SignalItem[] = [];

  signals.forEach((sig) => {
    const config = SIGNAL_DECAY_MAP[sig.type] || { weight: 5, halfLifeDays: 30 };
    const publishedTime = new Date(sig.publishedAt).getTime();
    const ageInDays = Math.max(0, (now - publishedTime) / (1000 * 60 * 60 * 24));
    
    // Half-life exponential decay formula: weight * 0.5^(age / halfLife)
    const decayMultiplier = Math.pow(0.5, ageInDays / config.halfLifeDays);
    const decayedPoints = config.weight * decayMultiplier * (sig.relevanceScore / 100);

    totalDecayedPoints += decayedPoints;

    if (decayedPoints >= 5) {
      topSignals.push(sig);
      intentNotes.push(
        `+${decayedPoints.toFixed(1)} pts: ${sig.type} (${Math.round(ageInDays)}d ago) - "${sig.title.slice(0, 60)}..."`
      );
    }
  });

  // Base multiplier and cap at 100
  const buyingIntentScore = Math.min(100, Math.round(totalDecayedPoints * 1.4));
  if (signals.length === 0) {
    intentNotes.push('No recent public trigger events discovered in the past 90 days');
  }

  // 3. CALCULATE DATA CONFIDENCE SCORE
  const confNotes: string[] = [];
  let emailPoints = 30;
  const verifiedEmails = contacts.flatMap((c) => c.contactPoints).filter((p) => p.verificationStatus === 'verified');
  if (verifiedEmails.length > 0) {
    emailPoints = 85;
    confNotes.push(`Found ${verifiedEmails.length} verified direct email(s)`);
  } else if (contacts.length > 0) {
    emailPoints = 50;
    confNotes.push(`Contacts found with pattern verification`);
  }

  let freshnessScore = 75;
  const directDetections = techs.filter((t) => t.status === 'Observed');
  confNotes.push(`${directDetections.length} technologies verified directly via DNS & script probe`);

  const dataConfidenceScore = Math.min(100, Math.round(emailPoints * 0.5 + freshnessScore * 0.3 + (signals.length > 0 ? 20 : 5)));

  // 4. PRIORITY SCORE
  const priorityScore = Math.round(
    icpFitScore * (icp.weightFit || 0.4) + buyingIntentScore * (icp.weightIntent || 0.6)
  );

  // 5. TAILORED OUTREACH HOOK & PITCH ANGLE
  let recommendedAngle = `Focus on how ${icp.serviceOffering} helps ${company.name} scale operations.`;
  let hook = `Noticed ${company.name}'s ongoing work`;
  if (topSignals.length > 0) {
    const primarySig = topSignals[0];
    if (primarySig.type === 'HIRING') {
      recommendedAngle = `Lead with their active hiring initiative: offer ${icp.serviceOffering} to ramp new team members faster and eliminate operational backlog.`;
      hook = `Saw you are actively expanding the team around ${company.name}`;
    } else if (primarySig.type === 'FUNDING') {
      recommendedAngle = `Congratulate on recent funding/milestone, position ${icp.serviceOffering} as a high-ROI catalyst to hit aggressive board targets.`;
      hook = `Congrats on the recent growth milestone at ${company.name}`;
    } else if (primarySig.type === 'TECH_CHANGE') {
      recommendedAngle = `Highlight integration synergies with their tech stack (${techs.slice(0, 3).map((t) => t.name).join(', ')}).`;
      hook = `Saw your team is modernizing your infrastructure`;
    }
  }

  const primaryContact = contacts[0]?.firstName || 'there';
  const suggestedColdEmail = {
    subject: `Quick question re: ${company.name}'s roadmap`,
    hook,
    body: `Hi ${primaryContact},\n\n${hook}. Often teams at your stage face capacity bottlenecks while trying to maintain velocity.\n\nWe built a platform that provides ${icp.serviceOffering}, helping companies like yours automate the heavy lifting with zero disruption to your existing stack.\n\nOpen to a brief 7-minute intro this week?`,
    callToAction: 'Would Thursday or Friday afternoon work better for a brief chat?',
  };

  return {
    icpFitScore,
    buyingIntentScore,
    dataConfidenceScore,
    priorityScore,
    fitBreakdown: {
      industryFit,
      sizeFit,
      techFit,
      roleFit,
      notes: fitNotes,
    },
    intentBreakdown: {
      rawSignalCount: signals.length,
      decayedPoints: Math.round(totalDecayedPoints),
      topSignals: topSignals.slice(0, 5),
      notes: intentNotes.slice(0, 5),
    },
    confidenceBreakdown: {
      verifiedEmailRatio: verifiedEmails.length / Math.max(1, contacts.length),
      freshnessScore,
      sourceDiversity: Math.min(100, (techs.length + signals.length + contacts.length) * 5),
      notes: confNotes,
    },
    recommendedAngle,
    suggestedColdEmail,
    calculatedAt: nowIso,
    scoringVersion: 'v1.0-halflife',
  };
}
