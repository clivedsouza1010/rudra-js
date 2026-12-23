import { listLookalikeReadings, verify, verifyFields, type Facts } from '@rudra-js/attested';
import { offeredCandidates } from './model-prompt.js';
import type { SignalDigest } from './signal-digest.js';
import type { TrackingInput } from './tracking-input.js';

const CLAIM_PATTERNS: { kind: string; patterns: RegExp[] }[] = [
  {
    kind: 'rating',
    patterns: [
      /\breviews?\b|\breviewed\b/,
      /\b(?:\d+(?:\.\d+)?|three|four|five)[\s-]?stars?\b/,
      /\bstars?[\s-]?ratings?\b/,
      /\b(?:customer|shopper|buyer|user|average|overall)[\s-]ratings?\b/,
      /\bratings?\s+of\s+[0-5]\.\d\b/,
      /\b[0-5](?:\.\d)?\s+out of\s+(?:5|five)\b/,
      /\b(?:highly|top|best|well|poorly|five|four)[\s-]rated\b/,
      /\brated\s+[0-5]\.\d\b/,
      /\brated\s+(?:[0-5]|three|four|five)\s+(?:stars?|out of)\b/,
      /\bbest[\s-]?sell(?:er|ers|ing)\b/,
      /(?:\bnumber one|\bno\.? ?1|#\s?1)[\s-]?sell(?:er|ers|ing)\b/,
      /\bloved by (?:thousands|hundreds|millions|\d)/,
    ],
  },
  {
    kind: 'price',
    patterns: [
      /[$£€¥₹]/,
      /\b\d+(?:\.\d+)?\s?(?:usd|eur|gbp|dollars?|pounds?|euros?)\b/,
      /\bdollars?\b|\beuros?\b/,
      /\b(?:usd|eur|gbp)\s?\d/,
      /\bkr\s?\d|\d\s?kr\b/,
      /\bpric(?:e|es|ed|ing)\b/,
      /\bwas\s+[$£€¥]?\s?\d[\d,.]*\s*[,;–—-]?\s*now\s+[$£€¥]?\s?\d/,
      /\bcheap(?:er|est)\b/,
      /\baffordable\b|\bbargain\b/,
      /\bcosts?\s+(?:less|more|only|just|about|around|[$£€¥]?\d)/,
      /\blow(?:er)?[\s-]cost\b/,
      /\bsaves?\s+(?:you\s+)?(?:money|cash|[$£€¥]\s?\d)/,
    ],
  },
  {
    kind: 'discount',
    patterns: [
      /\d+(?:\.\d+)?\s?(?:%|percent)\s*(?:off\b|discount|reduction|less\b)/,
      /\b(?:save|saving|savings|off|discount|extra|up to)\s+(?:up to\s+)?\d+(?:\.\d+)?\s?(?:%|percent)/,
      /\bdiscount(?:s|ed)?\b/,
      /\bsale\b|\bmarked down\b|\bdeal of\b/,
      /\bhalf[\s-]?(?:price|off)\b/,
      /\bsaves?\s+\d[\d.,]*\s+off\b/,
      /\bclearance\s+(?:sale|price|event|deal)\b|\bon clearance\b/,
      /\bprice reduced\b/,
      /\breduced price\b/,
      /\breduced by \d+\s?(?:%|percent)/,
      /\breduced\s+(?:this|next|last)\s+week\b/,
    ],
  },
  {
    kind: 'delivery',
    patterns: [
      /\bdelivery\b|\bshipping\b/,
      /\bnext[\s-]day\b|\bsame[\s-]day\b|\bovernight\b/,
      /\b(?:ships?|arrives?|arriving|delivered|by|before|in time for)\s+(?:on\s+)?(?:today|tomorrow|tonight|this week|next week|the weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/,
      /\b(?:ships?|arrives?|arriving)\s+(?:in|within)\s+\d/,
      /\bin time for\b/,
    ],
  },
  {
    kind: 'stock',
    patterns: [
      /\b(?:in|out of|low on) stock\b/,
      /\blimited stock\b/,
      /\brestocked?\b|\bsold out\b/,
      /\b(?:only\s+)?(?:\d+|a few|a handful|a couple|one|few)\s+(?:left|remain(?:s|ing)?)\b/,
      /\bonly\s+(?:two|three|four|five|six|seven|eight|nine|ten)\s+(?:left|remain(?:s|ing)?)\b/,
      /\bselling fast\b|\b(?:almost|nearly) gone\b|\bwhile stocks last\b/,
    ],
  },
];

const YOU =
  "\\byou(?:['’]?ve|\\s+have)?\\s+(?:(?:just|recently|previously|already|last|once|also)\\s+)?";

const UNSURE = '\\b(?:if|once|when|whether|unless|have|glad|wish|just as)\\s+';

const youDid = (verbs: string) =>
  new RegExp(`(?<!${UNSURE})${YOU}(?:${verbs})\\b(?!\\s+(?:about|as)\\b)`);

const QUESTION = '\\s+(?:an?|our)\\b[^.!?]{0,120}\\?';

const recently = (verbs: string) =>
  new RegExp(`(?<!${UNSURE}${YOU})\\b(?:previously|recently)\\s+(?:${verbs})\\b(?!${QUESTION})`);

const LATEST = '(?:last|latest|recent|previous|past)';

const TO_WISHLIST =
  '\\b[^.!?,;:()–—]{0,120}\\bto\\s+(?:(?:your|our|the|a)\\s+(?:[\\w-]+\\s+)?)?(?:wish[\\s-]?list|favou?rites)';

const INVITE = `(?:(?<!${YOU})put|pop|drop|slip|place|toss|nothing|room|space)`;

const ALREADY_THERE = '\\b(?:the|what|that|those)\\b';

const NOT_IN_CART_YET =
  `\\b(?:${INVITE}\\b[^.!?]{0,20}|` +
  `(?:${INVITE}|if|no|don['’]t have)\\b(?:(?!${ALREADY_THERE})[^.!?,;:()–—]){0,120})`;

const HISTORY_CLAIMS = {
  bought: [
    youDid('bought|purchased|ordered|picked up'),
    new RegExp(`\\byour ${LATEST} (?:[\\w-]+ ){0,2}(?:orders?|purchases?)\\b`),
    /\b(?:based on|inspired by|from) your (?:orders|purchases)\b/,
    /\byour (?:order|purchase|shopping) history\b/,
    recently('bought|purchased|ordered'),
    /\bthank(?:s| you) for (?:buying|ordering)\b/,
    /(?<!['’]d |\b(?:would|never) )\bbuy (?:it|them|these) again\b/,
  ],
  liked: [
    youDid('loved|liked|enjoyed|favou?rited|hearted|saved(?!\\s+(?:up|for|on)\\b)'),
    youDid('gave\\b[^.!?]{0,40}\\b(?:heart|thumbs[\\s-]up)'),
    youDid(`added${TO_WISHLIST}`),
    /\b(?:based on|inspired by|from|like) your (?:likes|favou?rites|wish[\s-]?list)\b/,
    /\byour (?:liked|saved) (?:items|products|favou?rites)\b/,
  ],
  viewed: [
    youDid('viewed|browsed|looked at|checked out|had (?:a look at|your eye on)'),
    youDid('(?:were|been)(?: just)? (?:looking at|browsing|viewing|eye?ing)'),
    /\bwe (?:noticed|saw) you (?:looking|browsing|viewing|checking out|eye?ing)\b/,
    recently('viewed'),
    /\byour (?:recent browsing|(?:browsing|viewing) history)\b/,
    youDid('kept coming back to'),
  ],
  cart: [
    youDid(`added(?!${TO_WISHLIST})`),
    youDid('left\\b[^.!?]{0,30}\\b(?:behind|in your (?:cart|basket|bag))'),
    new RegExp(`(?<!${NOT_IN_CART_YET})\\bin your (?:shopping )?(?:cart|basket|trolley)\\b`),
    /\b(?:goes|go|pairs?|works?) (?:\w+ )?with your (?:cart|basket)\b/,
    /\byour (?:cart|basket|bag) is (?:still )?waiting\b/,
    /\bsaved your (?:cart|basket|bag)\b/,
  ],
  unfinished: [/\bwhere you left off\b/],
  searched: [
    youDid('searched|typed|looked up'),
    youDid('were(?: just)? searching'),
    new RegExp(`\\byour ${LATEST} search(?:es)?\\b`),
    /\b(?:based on|inspired by|from|for|to) your search(?:es)?\b/,
  ],
};

export type HistoryKind = keyof typeof HISTORY_CLAIMS;

const HISTORY_KINDS = Object.keys(HISTORY_CLAIMS) as HistoryKind[];

export const MAX_COHORT_HISTORY: ReadonlySet<HistoryKind> = new Set<HistoryKind>([
  'bought',
  'cart',
  'unfinished',
  'searched',
]);

export interface ScreeningPhrases {
  readonly bannedPhrases?: readonly string[];
  readonly allowedPhrases?: readonly string[];
}

export function knownHistory(told: SignalDigest, shopper: SignalDigest): ReadonlySet<HistoryKind> {
  const hasViews = told.topViewed.length > 0 || told.currentSku !== undefined;
  const hasCart = shopper.cartSkus.length > 0;
  const hasSearch = [...told.recentSearches, shopper.searchQuery].some((query) => query?.trim());

  const isKnown: Record<HistoryKind, boolean> = {
    bought: shopper.purchasedSkus.length > 0,
    liked: told.likedSkus.length > 0,
    viewed: hasViews,
    cart: hasCart,
    unfinished: hasViews || hasCart,
    searched: hasSearch,
  };
  return new Set(HISTORY_KINDS.filter((kind) => isKnown[kind]));
}

export const ALLOWED_PHRASES = [
  'does not feel cheap',
  "doesn't feel cheap",
  'last few miles',
  'sustainable pace',
];

const FACT_DIGIT = /\p{Nd}/u;

export const NO_FACTS: readonly string[] = [];

export interface HostFacts {
  pooled: string[];
  bySku: Map<string, string[]>;
}

export function hostFacts(input: TrackingInput): HostFacts {
  const pooled = new Set<string>();
  const bySku = new Map<string, string[]>();

  for (const product of offeredCandidates(input)) {
    const own = [product.category, ...product.tags].filter((text) => FACT_DIGIT.test(text));
    bySku.set(product.sku, own);
    for (const fact of own) pooled.add(fact);
  }

  return { pooled: [...pooled], bySku };
}

function escapePattern(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;

function buildAllowanceMatchers(customAllowed: readonly string[] | undefined): RegExp[] {
  if (!customAllowed || customAllowed.length === 0) return [];

  const matchers: RegExp[] = [];
  for (const phrase of customAllowed) {
    for (const reading of listLookalikeReadings(phrase)) {
      if (LINE_BREAK.test(reading)) continue;
      const tidy = reading
        .replace(/[\u2018\u2019]/g, "'")
        .replace(/[-_\u2010-\u2015]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (tidy.length === 0) continue;

      const tokens = tidy.split(' ').map(escapePattern);
      const lead = /^[a-z0-9]/.test(tidy) ? '\\b' : '';
      const tail = /[a-z0-9]$/.test(tidy) ? 's?\\b' : '';
      const joiner = '(?:[^\\S\\n\\v\\f\\r\\u0085\\u2028\\u2029]|[-_\\u2010-\\u2015])+';
      matchers.push(new RegExp(`${lead}${tokens.join(joiner)}${tail}`, 'g'));
    }
  }
  return matchers;
}

function maskCustomAllowances(reading: string, matchers: readonly RegExp[]): string {
  if (matchers.length === 0) return reading;
  let masked = reading.replace(/[\u2018\u2019]/g, "'");
  for (const matcher of matchers) {
    masked = masked.replace(matcher, ' . ');
  }
  return masked;
}

function kindIn(reading: string): string | null {
  for (const claim of CLAIM_PATTERNS) {
    if (claim.patterns.some((pattern) => pattern.test(reading))) return claim.kind;
  }
  return null;
}

function claimIn(text: string, phrases?: ScreeningPhrases): string | null {
  const matchers = buildAllowanceMatchers(phrases?.allowedPhrases);
  for (const reading of listLookalikeReadings(text)) {
    const kind = kindIn(maskCustomAllowances(reading, matchers));
    if (kind !== null) return kind;
  }
  return null;
}

function claimsUnknownHistory(text: string, known: ReadonlySet<HistoryKind>): boolean {
  const readings = listLookalikeReadings(text);
  return HISTORY_KINDS.some(
    (kind) =>
      !known.has(kind) &&
      HISTORY_CLAIMS[kind].some((pattern) => readings.some((reading) => pattern.test(reading))),
  );
}

function factsForVerify(facts: readonly string[], phrases?: ScreeningPhrases): Facts {
  const allowedPhrases =
    phrases?.allowedPhrases && phrases.allowedPhrases.length > 0
      ? [...ALLOWED_PHRASES, ...phrases.allowedPhrases]
      : ALLOWED_PHRASES;
  return phrases?.bannedPhrases && phrases.bannedPhrases.length > 0
    ? { values: facts, allowedPhrases, bannedPhrases: phrases.bannedPhrases }
    : { values: facts, allowedPhrases };
}

export function unbackedClaim(
  raw: string,
  clamped: string,
  facts: readonly string[],
  known: ReadonlySet<HistoryKind>,
  phrases?: ScreeningPhrases,
): string | null {
  const kind = claimIn(raw, phrases) ?? claimIn(clamped, phrases);
  if (kind !== null) return kind;

  const result = verify(clamped, factsForVerify(facts, phrases));
  if (!result.quantity.supported) return 'quantity';
  if (!result.wording.supported) return 'wording';
  if (claimsUnknownHistory(raw, known) || claimsUnknownHistory(clamped, known)) return 'history';
  return null;
}

export function unbackedAcrossFields(
  first: string,
  second: string,
  known: ReadonlySet<HistoryKind>,
  phrases?: ScreeningPhrases,
): string | null {
  const joined = `${first} ${second}`;
  const kind = claimIn(joined, phrases);
  if (kind !== null) return kind;

  const across = verifyFields({ first, second }, factsForVerify(NO_FACTS, phrases));
  if (!across.acrossFields.supported) return 'wording';
  if (claimsUnknownHistory(joined, known)) return 'history';
  return null;
}
