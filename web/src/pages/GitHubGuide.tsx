import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { GuidePage } from '../components/GuidePage';
import { rise } from '../components/GuideBits';
import { QuickstartSection } from '../sections/github/QuickstartSection';
import { InstallSection } from '../sections/github/InstallSection';
import { ActionSection } from '../sections/github/ActionSection';
import { ProvidersSection } from '../sections/github/ProvidersSection';
import { FromClaudeSection } from '../sections/github/FromClaudeSection';
import { FixSection } from '../sections/github/FixSection';
import { ReviewSection } from '../sections/github/ReviewSection';
import { SecuritySection } from '../sections/github/SecuritySection';
import { AuditSection } from '../sections/github/AuditSection';
import { HistorySection } from '../sections/github/HistorySection';
import { RoutinesSection } from '../sections/github/RoutinesSection';
import { CiSection } from '../sections/github/CiSection';
import { MentionsSection } from '../sections/github/MentionsSection';
import { HelpSection } from '../sections/github/HelpSection';
import { ScannersSection } from '../sections/github/ScannersSection';
import { ArchitectureSection } from '../sections/github/ArchitectureSection';
import { SkillsSection } from '../sections/github/SkillsSection';
import { ConfigSection } from '../sections/github/ConfigSection';
import { CommandsSection } from '../sections/github/CommandsSection';
import { OrgSection } from '../sections/github/OrgSection';
import { DeploySection } from '../sections/github/DeploySection';
import { GhesSection } from '../sections/github/GhesSection';
import { CostSection } from '../sections/github/CostSection';
import { FaqSection } from '../sections/github/FaqSection';
import { ProofSection } from '../sections/github/ProofSection';
import { StewardSection } from '../sections/github/StewardSection';
import { ApprovalsSection } from '../sections/github/ApprovalsSection';
import { McpSection } from '../sections/github/McpSection';
import { DashboardSection } from '../sections/github/DashboardSection';
import { TOC_GROUPS } from '../sections/github/toc';

export function GitHubGuide() {
  return (
    <GuidePage
      toc={TOC_GROUPS}
      eyebrow="Documentation"
      title="Everything Forge does,"
      subtitle="and how to set it up."
      lead="One place for all of it: try it locally in two minutes, generate your workflow file, install it across an organization, and configure exactly what it does. Every capability below lists what starts it, what it produces, and a worked example."
    >
      <QuickstartSection />
      <ActionSection />
      <InstallSection />
      <OrgSection />
      <ProvidersSection />
      <FromClaudeSection />
      <ArchitectureSection />
      <ReviewSection />
      <ProofSection />
      <SecuritySection />
      <ScannersSection />
      <AuditSection />
      <ApprovalsSection />
      <FixSection />
      <CiSection />
      <StewardSection />
      <MentionsSection />
      <HelpSection />
      <RoutinesSection />
      <HistorySection />
      <ConfigSection />
      <CommandsSection />
      <SkillsSection />
      <McpSection />
      <DeploySection />
      <GhesSection />
      <DashboardSection />
      <CostSection />
      <FaqSection />

      <motion.div {...rise} className="flex flex-wrap gap-4 border-t border-white/[0.07] pt-12">
        <Link to="/schedules" className="btn btn-white !rounded-none !uppercase !tracking-[0.14em]">
          Schedules &amp; routines
        </Link>
        <Link to="/examples" className="btn btn-line !rounded-none !uppercase !tracking-[0.14em]">
          See real examples
        </Link>
      </motion.div>
    </GuidePage>
  );
}
