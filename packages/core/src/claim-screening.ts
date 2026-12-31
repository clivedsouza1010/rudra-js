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
      /\b(?:delivery|shipping|ships?|arrives?|arriving|delivered|by|before|in time for)\s+(?:on\s+)?(?:today|tomorrow|tonight|this week|next week|the weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/,
      /\b(?:delivery|shipping|ships?|arrives?|arriving|delivered)\s+(?:in|within)\s+\d/,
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

const GLOBAL_CLAIM_PATTERNS: { kind: string; patterns: RegExp[] }[] = CLAIM_PATTERNS.map(
  (claim) => ({
    kind: claim.kind,
    patterns: claim.patterns.map(
      (pattern) =>
        new RegExp(
          pattern.source,
          pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
        ),
    ),
  }),
);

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

interface TextSpan {
  start: number;
  end: number;
}

const LINE_BREAK = /[\n\v\f\r\u0085\u2028\u2029]/;
const HIDDEN =
  /[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Cc}]|(?=\p{Script=Inherited})[\p{Mn}\p{Me}]/gu;
const SPACING_CONTROL = /[\t\n\v\f\r\u0085]/;
const FULL_WIDTH = /[\uFF01-\uFF5E]/g;
const FULL_WIDTH_OFFSET = 0xfee0;
const SPACED_WORD_CHAR = '[\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{N}]';
const STARTS_SPACED_WORD = new RegExp(`^${SPACED_WORD_CHAR}`, 'u');
const ENDS_SPACED_WORD = new RegExp(`${SPACED_WORD_CHAR}$`, 'u');
const NUMBER_SPACE = '[ \\u00A0\\u2007\\u2008\\u2009\\u202F]';
const IN_THREES = `\\p{Nd}{1,3}(?:${NUMBER_SPACE}\\p{Nd}{3})+`;
const IN_PAIRS = `\\p{Nd}{1,2}(?:${NUMBER_SPACE}\\p{Nd}{2}){1,9}(?:${NUMBER_SPACE}\\p{Nd}{3})+`;
const MAGNITUDES = '[十百千万萬億亿兆천만억조]*';
const WRITTEN_NUMBER = new RegExp(
  `(?<!\\p{N})(?:${IN_THREES}|${IN_PAIRS}|\\p{N}+)(?!\\p{Nd})(?:[.,'\\u2018\\u2019\\u066B\\u066C]\\p{N}+)*${MAGNITUDES}`,
  'gu',
);

function toPlainText(text: string): string {
  return text
    .normalize('NFC')
    .replace(HIDDEN, (char) => (SPACING_CONTROL.test(char) ? char : ''))
    .replace(FULL_WIDTH, (char) => String.fromCharCode(char.charCodeAt(0) - FULL_WIDTH_OFFSET))
    .replace(/[\u2018\u2019]/g, "'");
}

function buildAllowanceMatchers(readings: readonly string[]): RegExp[] {
  const seen = new Set<string>();
  const matchers: RegExp[] = [];
  for (const reading of readings) {
    if (LINE_BREAK.test(reading)) continue;
    const tidy = reading
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[-_\u2010-\u2015]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (tidy.length === 0 || seen.has(tidy)) continue;
    seen.add(tidy);

    const tokens = tidy.split(' ').map(escapePattern);
    const lead = STARTS_SPACED_WORD.test(tidy) ? `(?<!${SPACED_WORD_CHAR})` : '';
    const tail = ENDS_SPACED_WORD.test(tidy) ? `s?(?!${SPACED_WORD_CHAR})` : '';
    const joiner = '(?:[^\\S\\n\\v\\f\\r\\u0085\\u2028\\u2029]|[-_\\u2010-\\u2015])+';
    matchers.push(new RegExp(`${lead}${tokens.join(joiner)}${tail}`, 'giu'));
  }
  return matchers;
}

function buildFoldedMatchers(phrases?: ScreeningPhrases): RegExp[] {
  return buildAllowanceMatchers((phrases?.allowedPhrases ?? []).flatMap(listLookalikeReadings));
}

function buildPlainMatchers(phrases?: ScreeningPhrases): RegExp[] {
  return buildAllowanceMatchers((phrases?.allowedPhrases ?? []).map(toPlainText));
}

function spansOf(text: string, pattern: RegExp): TextSpan[] {
  return [...text.matchAll(pattern)]
    .filter((match) => match[0].length > 0)
    .map((match) => ({ start: match.index, end: match.index + match[0].length }));
}

function allowedSpansIn(text: string, matchers: readonly RegExp[]): TextSpan[] {
  const normalised = text.replace(/[\u2018\u2019]/g, "'");
  return matchers.flatMap((matcher) => spansOf(normalised, matcher));
}

function wholeNumberSpansIn(
  text: string,
  matchers: readonly RegExp[],
  numbersIn = text,
): TextSpan[] {
  const spans = allowedSpansIn(text, matchers);
  if (spans.length === 0) return spans;

  const insideNumbers = new Set<number>();
  for (const { start, end } of spansOf(numbersIn, WRITTEN_NUMBER)) {
    for (let at = start + 1; at < end; at += 1) insideNumbers.add(at);
  }
  return spans.filter(({ start, end }) => !insideNumbers.has(start) && !insideNumbers.has(end));
}

function isCoveredByAllowance(start: number, end: number, spans: readonly TextSpan[]): boolean {
  return spans.some((span) => span.start <= start && end <= span.end);
}

function stripCustomAllowedSpans(text: string, matchers: readonly RegExp[]): string {
  const plain = toPlainText(text);
  const spans = wholeNumberSpansIn(plain, matchers);
  if (spans.length === 0) return text;

  const ordered = spans.toSorted((a, b) => a.start - b.start || b.end - a.end);
  const merged: TextSpan[] = [];
  for (const span of ordered) {
    const previous = merged.at(-1);
    if (previous && span.start <= previous.end) {
      previous.end = Math.max(previous.end, span.end);
    } else {
      merged.push({ ...span });
    }
  }

  let out = '';
  let cursor = 0;
  for (const span of merged) {
    out += plain.slice(cursor, span.start) + ' | ';
    cursor = span.end;
  }
  out += plain.slice(cursor);
  return out;
}

function kindIn(reading: string, spans: readonly TextSpan[]): string | null {
  for (const claim of GLOBAL_CLAIM_PATTERNS) {
    for (const pattern of claim.patterns) {
      for (const match of reading.matchAll(pattern)) {
        const start = match.index ?? 0;
        const end = start + match[0].length;
        if (!isCoveredByAllowance(start, end, spans)) return claim.kind;
      }
    }
  }
  return null;
}

function claimIn(text: string, matchers: readonly RegExp[]): string | null {
  for (const reading of listLookalikeReadings(text)) {
    const kind = kindIn(reading, wholeNumberSpansIn(reading, matchers));
    if (kind !== null) return kind;
  }
  return null;
}

function claimAcross(first: string, second: string, matchers: readonly RegExp[]): string | null {
  for (const twoLines of listLookalikeReadings(`${first}\n${second}`)) {
    const oneLine = twoLines.replaceAll('\n', ' ');
    const kind = kindIn(oneLine, wholeNumberSpansIn(oneLine, matchers, twoLines));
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
  const matchers = buildFoldedMatchers(phrases);
  const kind = claimIn(raw, matchers) ?? claimIn(clamped, matchers);
  if (kind !== null) return kind;

  const preparedFacts = factsForVerify(facts, phrases);
  const result = verify(clamped, preparedFacts);
  if (!result.quantity.supported) {
    const plainMatchers = buildPlainMatchers(phrases);
    if (plainMatchers.length === 0) return 'quantity';
    const stripped = stripCustomAllowedSpans(clamped, plainMatchers);
    if (!verify(stripped, preparedFacts).quantity.supported) return 'quantity';
  }
  if (!result.wording.supported) return 'wording';
  if (claimsUnknownHistory(raw, known) || claimsUnknownHistory(clamped, known)) return 'history';
  return null;
}

const TRAILING_OBJECT_YOU =
  /\b(?:for|to|with|around|near|about|from|of|on|at|by|behind|beside|between|into|onto|over|under|within|without)\s+you[^a-z0-9]*$/;

function endsWithObjectYou(text: string): boolean {
  return listLookalikeReadings(text).some((reading) => TRAILING_OBJECT_YOU.test(reading));
}

const ENDS_IN_LOWERCASE_WORD = /(?:^|\s)\p{Ll}\S*$/u;
const STARTS_WITH_CAPITAL = /^\p{Lu}/u;
const STARTS_IN_SENTENCE_CASE = /^\p{Lu}\S*\s+\p{Ll}/u;

function startsNewSentence(first: string, second: string): boolean {
  if (STARTS_IN_SENTENCE_CASE.test(second)) return true;
  return STARTS_WITH_CAPITAL.test(second) && ENDS_IN_LOWERCASE_WORD.test(first);
}

export function unbackedAcrossFields(
  first: string,
  second: string,
  known: ReadonlySet<HistoryKind>,
  phrases?: ScreeningPhrases,
): string | null {
  if (startsNewSentence(first, second)) return null;

  const matchers = buildFoldedMatchers(phrases);
  const kind = claimAcross(first, second, matchers);
  if (kind !== null) return kind;

  const across = verifyFields({ first, second }, factsForVerify(NO_FACTS, phrases));
  if (!across.acrossFields.supported) return 'wording';
  const historyJoined = endsWithObjectYou(first) ? `${first}. ${second}` : `${first} ${second}`;
  if (claimsUnknownHistory(historyJoined, known)) return 'history';
  return null;
}
