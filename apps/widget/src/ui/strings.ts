/**
 * Every string the panel shows (W-05). Projects can override any of them
 * through `branding.strings`; `{name}`-style holes are filled at render time.
 */
export const EN = {
  dialogLabel: 'Send feedback to {project}',
  dialogFallback: 'Send feedback',
  headerFor: 'for {project}',
  close: 'Close',
  question: "What's going on?",
  typeGroup: 'Type (optional)',
  type_bug: 'Bug',
  type_idea: 'Idea',
  type_question: 'Question',
  type_praise: 'Praise',
  textRequired: 'Write a few words first.',
  screenshot: 'Screenshot',
  screenshotTaking: 'Taking screenshot…',
  screenshotAlt: 'Screenshot of this page, with private fields hidden',
  removeScreenshot: 'Remove screenshot',
  pointAtIt: 'Point at it',
  removePinned: 'Remove pinned element',
  privateElement: 'Private element',
  pickHint: "Click the part of the page that's wrong",
  pickKeys: 'Or press Tab to move between items and Enter to choose.',
  cancel: 'Cancel',
  alsoSends: 'Otto also sends {items}.',
  item_page: 'the page address',
  item_browser: 'your browser details',
  item_console: '{n} console {errors}',
  item_network: '{n} failed {requests}',
  item_trail: 'your last {n} clicks',
  item_trail_one: 'your last click',
  item_element: 'the item you pointed at',
  never: 'Never what you type into fields, passwords, or anything the site marks private.',
  seeDetails: 'See exactly what is sent',
  hideDetails: 'Hide details',
  more: '{n} more',
  detail_page: 'Page',
  detail_error: 'Error',
  detail_request: 'Request',
  detail_clicked: 'Clicked',
  detail_pointed: 'Pointed at',
  detail_screenshot: 'Screenshot, with fields and private areas hidden',
  detail_browser: 'Browser',
  email: 'Email',
  optional: '(optional)',
  emailHint: "So we can tell you when it's fixed.",
  emailInvalid: 'Check the email address, or leave it empty.',
  send: 'Send to {project}',
  sendFallback: 'Send',
  sending: 'Sending…',
  retry: 'Try again',
  errorOffline: "Couldn't send: the connection dropped. Your words are still here.",
  errorRateLimited: 'Too much feedback from here just now. Try again in a minute.',
  errorRejected: "Couldn't send that. Your words are still here.",
  errorServer: 'Something went wrong on our side. Your words are still here.',
  sentTitle: 'Sent. Thanks for telling us.',
  sentRef: 'Your reference is',
  stage_sent: 'Sent',
  stage_linear: 'In Linear',
  stage_fixed: 'Fixed',
  stage_back: 'Back to you',
  sentEmail: "We'll email you when it's fixed.",
  sentNoEmail: 'Keep the reference if you want to follow up.',
  done: 'Done',
  followupTitle: 'A quick follow-up',
  followupHint: 'Answer what you can, or skip. It helps the team act on it sooner.',
  followupSkip: 'Skip and send',
  followupBack: 'Edit your feedback',
  promptLabel: 'A quick question',
  promptHint: 'You can tell us, or say not now.',
  promptTellUs: 'Tell us',
  promptNotNow: 'Not now',
  promptMute: "Don't ask again",
} as const;

export type StringKey = keyof typeof EN;
export type Strings = (key: StringKey, vars?: Record<string, string | number>) => string;

export function createStrings(overrides: Record<string, string> = {}): Strings {
  return (key, vars) => {
    const template = overrides[key] ?? EN[key];
    return template.replace(/\{(\w+)\}/g, (match, name: string) =>
      vars && name in vars ? String(vars[name]) : match,
    );
  };
}

/** "a", "a and b", "a, b and c". */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
