/**
 * The first-visit onboarding: one sequence for the whole platform, shown on whichever
 * page someone arrives at (components/Onboarding.astro). Edit the words here.
 *
 * Placeholders filled in at build time: {problems} (how many problems), {open} (how many
 * are open), {orgs} (organisations mapped), {projects} (projects tracked),
 * {example} (an open problem's title) and {chance} (its chance by 2050 today).
 */

export const ONBOARDING = {
  steps: [
    {
      id: 'why',
      kicker: 'Welcome to Keystone',
      title: 'A hundred problems will decide this century.',
      body: 'Clean electricity for everyone. Cures for diseases we still can’t treat. Food, water and a stable climate for ten billion people. No single company, lab or government will solve them. Many people working on the right things can.',
    },
    {
      id: 'mission',
      kicker: 'Our mission',
      title: 'Make the path to solving them visible, so anyone can help walk it.',
      body: 'For each problem we lay out the goal, the parts that have to happen, the steps under each, and the projects moving them. It’s all open, and anyone can improve it.',
    },
    {
      id: 'evidence',
      kicker: 'What’s working',
      title: 'See where effort is going, and where it’s missing.',
      body: 'We map {orgs} organisations and {projects} projects, and a model shows how much each one moves the odds. Today, the odds that “{example}” happens by 2050 are {chance}. That number isn’t fixed. Projects change it.',
    },
    {
      id: 'you',
      kicker: 'Your part',
      title: 'What would you like to do?',
      body: 'Pick what fits. We’ll take you to the right place to start.',
    },
    {
      id: 'go',
      kicker: 'Your first step',
      title: 'Small actions add up when they point the same way.',
      body: 'Every project here is visible to everyone working on the problem, so your work joins theirs instead of starting from zero.',
    },
  ],
  /** Step "you": the choices, and where each one leads ({p} = the problem's path). */
  interests: [
    { id: 'build', label: 'Build something', hint: 'Start a project and find people', cta: 'Open a project', href: '{p}projects/new/' },
    { id: 'join', label: 'Join a team', hint: 'Lend your skills to a project', cta: 'See projects looking for people', href: '{p}projects/' },
    { id: 'fund', label: 'Fund or support', hint: 'Back the projects that matter most', cta: 'See the leading projects', href: '{p}#projects' },
    { id: 'research', label: 'Research', hint: 'Fill the gaps nobody is working on', cta: 'See where nobody is working', href: '{p}field/' },
    { id: 'explore', label: 'Just look around', hint: 'Understand the problem first', cta: 'Show me what to do next', href: '{p}' },
  ],
  finish: 'Look around on my own',
} as const;

export type Interest = (typeof ONBOARDING.interests)[number]['id'];
