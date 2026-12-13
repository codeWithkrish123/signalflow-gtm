import {
  Dossier,
  AccountComparisonItem,
  AccountComparisonResult,
  BuyerReadiness,
} from '../types/job.js';
import { ICPProfile } from '../types/scores.js';

export interface SellerComparisonContext {
  companyName?: string;
  productDescription?: string;
  valuePropositions?: string[];
}

export function classifyBuyerReadiness(d: Dossier): BuyerReadiness {
  const hiringOrPainSignals = d.signals.filter(
    (s) => s.type === 'HIRING' || s.type === 'CHALLENGE_OR_PAIN'
  );
  const triggerSignals = d.signals.filter((s) =>
    ['HIRING', 'CHALLENGE_OR_PAIN', 'TECH_CHANGE', 'EXPANSION', 'FUNDING'].includes(s.type)
  );

  if (d.signals.length === 0 && d.technographics.length === 0 && !d.company.description) {
    return 'INSUFFICIENT_EVIDENCE';
  }
  if (hiringOrPainSignals.length > 0 && d.scores.buyingIntentScore >= 55) {
    return 'ACTIVE_BUYING_EVIDENCE';
  }
  if (
    (d.scores.icpFitScore >= 55 && (triggerSignals.length > 0 || d.technographics.length >= 2)) ||
    d.scores.buyingIntentScore >= 40
  ) {
    return 'POTENTIAL_NEED';
  }
  if (d.scores.icpFitScore >= 55) {
    return 'STRONG_ICP_MATCH';
  }
  if (d.signals.length === 0 && d.scores.dataConfidenceScore < 45) {
    return 'INSUFFICIENT_EVIDENCE';
  }
  return d.signals.length > 0 ? 'POTENTIAL_NEED' : 'INSUFFICIENT_EVIDENCE';
}

export function compareAccounts(
  dossiers: Dossier[],
  icp?: ICPProfile,
  sellerContext?: SellerComparisonContext
): AccountComparisonResult {
  if (!dossiers || dossiers.length === 0) {
    return {
      accounts: [],
      topPickDomain: '',
      topPickReason: 'No accounts provided for comparison.',
      comparisonNarrative: 'No researched target accounts available to compare yet.',
      synthesizedBy: 'deterministic',
      comparedAt: new Date().toISOString(),
    };
  }

  // Sort descending by priorityScore, then buyingIntentScore, then icpFitScore
  const sorted = [...dossiers].sort((a, b) => {
    if (b.scores.priorityScore !== a.scores.priorityScore) {
      return b.scores.priorityScore - a.scores.priorityScore;
    }
    if (b.scores.buyingIntentScore !== a.scores.buyingIntentScore) {
      return b.scores.buyingIntentScore - a.scores.buyingIntentScore;
    }
    return b.scores.icpFitScore - a.scores.icpFitScore;
  });

  const offeringLabel =
    sellerContext?.companyName ||
    icp?.serviceOffering ||
    'your offering';

  const accounts: AccountComparisonItem[] = sorted.map((d, index) => {
    const rank = index + 1;
    const score = d.scores.priorityScore;
    let readinessBadge: 'HIGH_PRIORITY' | 'WARM_PROSPECT' | 'NURTURE' = 'NURTURE';
    if (score >= 50) {
      readinessBadge = 'HIGH_PRIORITY';
    } else if (score >= 30) {
      readinessBadge = 'WARM_PROSPECT';
    }

    const buyerReadiness = classifyBuyerReadiness(d);

    const hiringSignals = d.signals.filter((s) => s.type === 'HIRING');
    const triggerSignals = d.signals.filter((s) =>
      ['HIRING', 'CHALLENGE_OR_PAIN', 'TECH_CHANGE', 'EXPANSION', 'FUNDING'].includes(s.type)
    );
    const directTechs = d.technographics.filter((t) => t.status === 'Observed');
    const verifiedContacts = d.contacts.filter((c) =>
      c.contactPoints.some((p) => p.verificationStatus === 'verified')
    );

    const matchedNeedSignals: string[] = [];
    for (const sig of triggerSignals.slice(0, 3)) {
      matchedNeedSignals.push(`${sig.type}: ${sig.title}`);
    }
    if (directTechs.length > 0) {
      matchedNeedSignals.push(
        `Verified stack: ${directTechs.map((t) => t.name).slice(0, 3).join(', ')}`
      );
    }

    const missingEvidence: string[] = [];
    if (verifiedContacts.length === 0) {
      missingEvidence.push(
        d.contacts.length === 0
          ? 'No direct decision-maker emails retrieved yet'
          : 'Discovered contacts lack verified email status'
      );
    }
    if (d.signals.length === 0) {
      missingEvidence.push('No public hiring, news, or pain trigger events verified');
    }
    if (!d.company.employeeCount && !d.company.employeeRange) {
      missingEvidence.push('Exact company headcount not verified');
    }

    let keyDifferentiator = `${d.technographics.length} tools detected across infrastructure.`;
    if (hiringSignals.length > 0) {
      keyDifferentiator = `Active hiring momentum detected (${hiringSignals.length} role signals).`;
    } else if (verifiedContacts.length > 0) {
      keyDifferentiator = `High contact accuracy: ${verifiedContacts.length} verified leadership emails.`;
    } else if (directTechs.length >= 3) {
      keyDifferentiator = `Deep tech observability: ${directTechs.map((t) => t.name).slice(0, 2).join(', ')} verified.`;
    }

    const primaryContact = d.contacts[0];
    const recommendedFirstOutreachTarget = primaryContact
      ? `${primaryContact.fullName} (${primaryContact.title})`
      : icp?.targetRoles?.[0] || 'CTO / Head of Engineering';

    let whyTheyNeedProduct = '';
    if (buyerReadiness === 'ACTIVE_BUYING_EVIDENCE') {
      whyTheyNeedProduct = `${d.company.name} exhibits active buying-trigger evidence (${matchedNeedSignals
        .slice(0, 2)
        .join('; ')}) directly relevant to ${offeringLabel}. Approach ${recommendedFirstOutreachTarget} with problem-specific evidence.`;
    } else if (buyerReadiness === 'POTENTIAL_NEED') {
      whyTheyNeedProduct = `${d.company.name} aligns with your ICP (${d.scores.icpFitScore}% fit) and shows relevant operational clues (${
        matchedNeedSignals.slice(0, 2).join('; ') || d.company.industry || 'tech stack overlap'
      }) suggesting a potential need for ${offeringLabel}, though active procurement is not confirmed.`;
    } else if (buyerReadiness === 'STRONG_ICP_MATCH') {
      whyTheyNeedProduct = `${d.company.name} matches target company criteria (${d.scores.icpFitScore}% ICP fit), but lacks strong recent buying triggers. Monitor or nurture for upcoming hiring/expansion signals.`;
    } else {
      whyTheyNeedProduct = `Insufficient verified buying evidence for ${d.company.name} so far. Re-run live research or enrich missing firmographics and signals before prioritizing outreach.`;
    }

    const matchSummary = `${d.scores.icpFitScore}% ICP Fit, ${d.scores.buyingIntentScore}% Intent, ${d.technographics.length} tech observations`;

    return {
      domain: d.company.domain,
      dossier: d,
      rank,
      readinessBadge,
      buyerReadiness,
      keyDifferentiator,
      whyTheyNeedProduct,
      matchedNeedSignals: matchedNeedSignals.slice(0, 4),
      missingEvidence: missingEvidence.slice(0, 3),
      recommendedOutreachPlay: d.scores.recommendedAngle,
      recommendedFirstOutreachTarget,
      matchSummary,
    };
  });

  const topPick = accounts[0]!;
  const runnerUp = accounts[1];
  const topPickReason = `Ranked #1 with Priority Score of ${topPick.dossier.scores.priorityScore}/100 (${(topPick.buyerReadiness || 'POTENTIAL_NEED').replace(/_/g, ' ')}). ${topPick.keyDifferentiator} Recommended first reach out to ${topPick.recommendedFirstOutreachTarget}.`;

  const comparisonNarrative = runnerUp
    ? `${topPick.dossier.company.name} (#1, ${topPick.dossier.scores.priorityScore}% priority / ${topPick.dossier.scores.buyingIntentScore}% intent) stands out above ${runnerUp.dossier.company.name} (#2, ${runnerUp.dossier.scores.priorityScore}% priority) primarily due to: ${topPick.keyDifferentiator}`
    : `${topPick.dossier.company.name} is evaluated at ${topPick.dossier.scores.priorityScore}% priority (${topPick.dossier.scores.icpFitScore}% ICP fit, ${topPick.dossier.scores.buyingIntentScore}% intent).`;

  return {
    accounts,
    topPickDomain: topPick.domain,
    topPickReason,
    comparisonNarrative,
    synthesizedBy: 'deterministic',
    comparedAt: new Date().toISOString(),
  };
}
