# Pull Request Guidelines

Our goal is to keep PRs focused, reduce review times and maintain confidence in what we ship.

## Before creating a PR

- Keep PRs as small as possible while delivering a self-contained change.
- Split unrelated concerns and functionality whenever possible.
- Use feature flags to deliver larger features incrementally.
- Perform an in-depth self-review using AI tools where available.
- Provide context, expected behaviour and evidence of how you verified the change.

## When approving a PR

By approving a PR, you confirm that:

- You understand the problem being solved.
- You have verified the expected behaviour.
- You have sufficient evidence for the risk introduced by the change.

Review depth should be proportional to risk. For large changes, authentication updates or core dependency upgrades, check out the branch and smoke test the affected flows. Involve QA when needed.

## Before leaving a comment

- Think twice before commenting. Every comment costs someone time.
- Focus on product behaviour and technical decisions. Leave routine style feedback to automated tools.
- Always prefix non-blocking comments with `NAB` (Not a Blocker).
- Create a follow-up issue for important but non-blocking improvements.
- Only request changes when something genuinely prevents the PR from being merged.
