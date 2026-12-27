import { Header, Footer } from '../components/Layout';
import { ScrollProgress } from '../components/ScrollProgress';
import { Hero } from '../sections/landing/Hero';
import { StatsStrip } from '../sections/landing/StatsStrip';
import { GetStarted } from '../sections/landing/GetStarted';
import { ReviewEngine } from '../sections/landing/ReviewEngine';
import { ForgeHub } from '../sections/landing/ForgeHub';
import { Powers } from '../sections/landing/Powers';
import { WhatItDoes } from '../sections/landing/WhatItDoes';
import { WhatWeCheck } from '../sections/landing/WhatWeCheck';
import { DependencyDemo } from '../sections/landing/DependencyDemo';
import { SkillsStrip } from '../sections/landing/SkillsStrip';
import { Automation } from '../sections/landing/Automation';
import { DashboardTour } from '../sections/landing/DashboardTour';
import { TrustSection } from '../sections/landing/TrustSection';
import { Shipped } from '../sections/landing/Shipped';
import { Pipeline } from '../sections/landing/Pipeline';
import { Comparison } from '../sections/landing/Comparison';
import { Economics } from '../sections/landing/Economics';
import { Principle } from '../sections/landing/Principle';
import { CallToAction } from '../sections/landing/CallToAction';

export function Landing() {
  return (
    <>
      <ScrollProgress />
      <Header onLanding />
      <Hero />
      <StatsStrip />
      <GetStarted />
      <ReviewEngine />
      <ForgeHub />
      <Powers />
      <WhatItDoes />
      <WhatWeCheck />
      <DependencyDemo />
      <SkillsStrip />
      <Automation />
      <DashboardTour />
      <TrustSection />
      <Shipped />
      <Pipeline />
      <Comparison />
      <Economics />
      <Principle />
      <CallToAction />
      <Footer />
    </>
  );
}
