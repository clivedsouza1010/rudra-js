import { describe, expect, it } from 'vitest';
import { BANNED_PHRASES } from './phrases.js';
import { verify, verifyFields } from './verify.js';

const NOTHING = { values: [] };

function tokensOf(findings: { token: string }[]): string[] {
  const out: string[] = [];
  for (const finding of findings) out.push(finding.token);
  return out;
}

describe('verify — the quantity layer', () => {
  it('supports a number the host stands behind', () => {
    const result = verify('Yours for $39', { values: [39] });
    expect(result.supported).toBe(true);
    expect(result.quantity.findings).toEqual([]);
  });

  it('rejects a number the host never supplied', () => {
    const result = verify('Only 2 left', { values: [39] });
    expect(result.supported).toBe(false);
    expect(result.quantity.supported).toBe(false);
    expect(result.quantity.findings).toEqual([
      {
        layer: 'quantity',
        token: '2',
        reason: 'quantity: "2" is not a value the supplied facts carry',
      },
    ]);
  });

  it('takes a bigint fact, which is the only way to hand it an id past 2^53', () => {
    const facts = { values: [9007199254740993n] };
    expect(verify('Order 9007199254740993 confirmed', facts).supported).toBe(true);
    expect(verify('Order 9007199254740992 confirmed', facts).supported).toBe(false);
  });

  it('stands behind nothing for a fact it cannot read, rather than throwing', () => {
    const facts = { values: [null, 39] } as unknown as { values: (string | number)[] };
    expect(verify('Yours for $39', facts).supported).toBe(true);
    expect(verify('Only 2 left', facts).supported).toBe(false);
  });

  it('rejects every number it cannot stand behind, not just the first', () => {
    const result = verify('Was 60, now 39', { values: [39] });
    expect(tokensOf(result.quantity.findings)).toEqual(['60']);

    const both = verify('Was 60, now 45', { values: [39] });
    expect(tokensOf(both.quantity.findings)).toEqual(['60', '45']);
  });

  it('names an unsupported token once, however often it is written', () => {
    const result = verify('Only 2 left, just 2 remaining', NOTHING);
    expect(tokensOf(result.quantity.findings)).toEqual(['2']);
  });

  it('counts what it checked, so a check that checked nothing is visible', () => {
    expect(verify('Was 60, now 39', { values: [39, 60] }).quantity.checked).toBe(2);
    expect(verify('Built for long days', NOTHING).quantity.checked).toBe(0);
  });

  it('passes text with no number in it', () => {
    const result = verify('Built for long days on the trail', NOTHING);
    expect(result.supported).toBe(true);
  });

  it('reads the host facts in any shape they were written', () => {
    expect(verify('$1,299', { values: ['USD 1299.00'] }).supported).toBe(true);
    expect(verify('1.299 Euro', { values: [1299] }).supported).toBe(true);
  });

  it('does not care what language the sentence is in', () => {
    expect(verify('Nur noch 2 übrig', { values: [2] }).quantity.supported).toBe(true);
    expect(verify('Nur noch 2 übrig', { values: [39] }).quantity.supported).toBe(false);
    expect(verify('4,8 von 5', { values: [4.8, 5] }).quantity.supported).toBe(true);
    expect(verify('4,8 von 5', { values: [5] }).quantity.supported).toBe(false);
  });

  it('matches a decimal the host wrote with the other separator', () => {
    expect(verify('4,8 stars', { values: ['4.8'] }).quantity.supported).toBe(true);
  });

  it('reads a numeral the host wrote in another script', () => {
    expect(verify('٣٩ euro', { values: [39] }).quantity.supported).toBe(true);
  });

  it('reads a number the host wrote large or small enough for String to use an exponent', () => {
    expect(verify('Only 21 sold', { values: [1e21] }).supported).toBe(false);
    expect(verify('1 left', { values: [1e21] }).supported).toBe(false);
    expect(verify('1000000000000000000000 in stock', { values: [1e21] }).quantity.supported).toBe(
      true,
    );
    expect(
      verify('1,000,000,000,000,000,000,000 made', { values: [1e21] }).quantity.supported,
    ).toBe(true);
    expect(verify('7 left', { values: [1e-7] }).supported).toBe(false);
    expect(verify('0.0000001 grams', { values: [1e-7] }).quantity.supported).toBe(true);
  });

  it('survives a host value whose exponent is past anything a shop could mean', () => {
    const wild = ['1e2000000000', '1e-2000000000', '-2.5e400000000', `1e${'9'.repeat(400)}`];
    for (const value of wild) {
      expect(verify('1000000 sold', { values: [value] }).quantity.supported).toBe(false);
    }
    expect(verify('1000000 sold', { values: ['1e6'] }).quantity.supported).toBe(true);
  });

  it('reads each fact list on its own, whatever was verified before it', () => {
    const green = ['3 season'];
    const blue = ['4 season'];
    expect(verify('a 3 season quilt', { values: green }).quantity.supported).toBe(true);
    expect(verify('a 3 season quilt', { values: blue }).quantity.supported).toBe(false);
    expect(verify('a 3 season quilt', { values: green }).quantity.supported).toBe(true);
  });

  it('reads a list the host wrote to again, at the same array', () => {
    const facts = ['3 season'];
    expect(verify('a 3 season quilt', { values: facts }).quantity.supported).toBe(true);

    facts[0] = '4 season';
    expect(verify('a 3 season quilt', { values: facts }).quantity.supported).toBe(false);
    expect(verify('a 4 season quilt', { values: facts }).quantity.supported).toBe(true);

    facts.push('2 person');
    expect(verify('a 2 person tent', { values: facts }).quantity.supported).toBe(true);

    facts.length = 0;
    expect(verify('a 4 season quilt', { values: facts }).quantity.supported).toBe(false);
  });

  it('calls the quantity layer a proof', () => {
    expect(verify('anything', NOTHING).quantity.strength).toBe('proof');
  });
});

describe('verify — quantities a grouping mark used to manufacture', () => {
  const SHOP = { values: [39.99, 4.8, 210, 12, 20, 'TR-101'] };

  it('will not let a fact of 4.8 stand behind a written 4.800', () => {
    expect(verify('4.800 Bewertungen', SHOP).supported).toBe(false);
    expect(tokensOf(verify('4.800 Bewertungen', SHOP).quantity.findings)).toEqual(['4.800']);
  });

  it('will not let any small fact stand behind that fact times a thousand', () => {
    expect(verify('Schon 20.000 Mal verkauft', SHOP).supported).toBe(false);
    expect(verify('Über 12.000 zufriedene Kunden', SHOP).supported).toBe(false);
    expect(verify('通常39,990円のところ', SHOP).supported).toBe(false);
    expect(verify('Más de 4.800 valoraciones', SHOP).supported).toBe(false);
    expect(verify('4,800 customer reviews', SHOP).supported).toBe(false);
  });

  it('closes the same manufacture in the Arabic thousands mark', () => {
    expect(verify('٤\u066c٨٠٠ تقييم', SHOP).supported).toBe(false);
    expect(verify('٤\u066b٨ من ٥', { values: [4.8, 5] }).supported).toBe(true);
  });

  it('will not let a grouped fact mint a decimal the host never wrote', () => {
    expect(verify('Yours for $1.24', { values: ['$39.00', '1,240'] }).supported).toBe(false);
    expect(verify('Just 1.29 kg on your head', { values: ['Price 1,290'] }).supported).toBe(false);
  });

  it('stands behind a run no locale reads as a number when the host wrote it the same way', () => {
    expect(verify('Lieferung am 24.12.2026', { values: ['24.12.2026'] }).supported).toBe(true);
    expect(verify('Lieferung am 24.12.2026', { values: ['24.12.2027'] }).supported).toBe(false);
    expect(verify('Bluetooth 5.3.1', { values: ['5.3.2'] }).supported).toBe(false);
  });

  it('still supports the same number written the way another locale groups it', () => {
    expect(verify('Only 1 299 pairs made.', { values: ['1299 pairs made'] }).supported).toBe(true);
    expect(verify("1'299 in Zurich", { values: [1299] }).supported).toBe(true);
    expect(verify('Prix: 1 299,00 €', { values: ['1299.00'] }).supported).toBe(true);
    expect(verify('₹1,29,999', { values: [129999] }).supported).toBe(true);
  });
});

describe('verify — numerals the layer cannot read', () => {
  it('rejects a magnitude mark glued to a supported digit', () => {
    const facts = { values: [4.8, 12] };
    expect(verify('4.8万件のレビュー', facts).supported).toBe(false);
    expect(verify('販売数12万点', facts).supported).toBe(false);
    expect(verify('4.8k reviews', facts).supported).toBe(false);
    expect(verify('12M sold', facts).supported).toBe(false);
  });

  it('says in the finding that the magnitude, not the digit, is what it cannot read', () => {
    const [finding] = verify('4.8万件のレビュー', { values: [4.8] }).quantity.findings;
    expect(finding?.token).toBe('4.8万');
    expect(finding?.reason).toContain('magnitude mark this layer cannot read');
  });

  it('rejects a numeric character that is not a decimal digit', () => {
    expect(verify('½ price today', { values: [39] }).supported).toBe(false);
    expect(verify('Only ② left at $39', { values: [39] }).supported).toBe(false);
    expect(verify('Only Ⅲ pairs left', { values: [39] }).supported).toBe(false);
    expect(verify('Now just $2⁹⁹', { values: ['2 year warranty'] }).supported).toBe(false);
  });

  it('names the character it cannot read, so the audit trail says why', () => {
    const [finding] = verify('½ price today', { values: [39] }).quantity.findings;
    expect(finding?.token).toBe('½');
    expect(finding?.reason).toContain('numeric character this layer cannot read');
  });

  it('counts an unreadable numeral as checked, because it did look at it', () => {
    expect(verify('Only ② left at $39', { values: [39] }).quantity.checked).toBe(2);
  });

  it('leaves a unit alone, so honest spec copy is not read as a magnitude claim', () => {
    expect(verify('Weighs 250 g', { values: [250] }).supported).toBe(true);
    expect(verify('1kg on the nose', { values: [1] }).supported).toBe(true);
  });
});

describe('verify — digits that render as something else', () => {
  it('reads a mathematical digit as the digit Unicode says it is', () => {
    expect(verify('Now only $𝟭𝟵.𝟵𝟵', { values: ['$99.99'] }).supported).toBe(false);
    expect(verify('Only 𝟮 left', { values: ['$99.99', '9 in stock'] }).supported).toBe(false);
    expect(verify('Now $𝟷𝟹.', { values: ['$99.00'] }).supported).toBe(false);
    expect(verify('Now just $12𝟶.', { values: ['$129.00'] }).supported).toBe(false);
  });

  it('supports a mathematical digit whose value the host did supply', () => {
    expect(verify('Now only $𝟭𝟵.𝟵𝟵', { values: ['$19.99'] }).supported).toBe(true);
  });

  it('will not let an invisible character split one number into two supported ones', () => {
    const facts = { values: ['2 year warranty', 'ships 13 March'] };
    expect(verify('Rated by 2\u200b13 shoppers.', facts).supported).toBe(false);
    expect(verify('Just $2\u00ad13 today.', facts).supported).toBe(false);
    expect(verify('Rated by 213 shoppers.', { values: [213] }).supported).toBe(true);
  });

  it('will not let a variation selector split one number into two supported ones', () => {
    expect(verify('$1\ufe0f3', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$1\ufe003', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$1\u{e0100}3', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$1\u034f3', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$1\u200b3', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$13', { values: [13] }).supported).toBe(true);
  });

  it('will not let a control character split one number into two supported ones', () => {
    expect(verify('$1\u00083', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$1\u001d3', { values: [1, 3] }).supported).toBe(false);
    expect(verify('$1\u00013', { values: [1, 3] }).supported).toBe(false);
  });

  it('will not let a combining mark split one number into two supported ones', () => {
    expect(verify('Yours for $4\u03059 today', { values: [4, 9] }).supported).toBe(false);
    expect(verify('Only 1\u03052 left', { values: [1, 2] }).supported).toBe(false);
    expect(verify('Since 1\u0305999', { values: [1, 999] }).supported).toBe(false);
  });

  it('still reads two numbers apart when what sits between them takes room', () => {
    expect(verify('Only 2\n3 left', { values: [2, 3] }).supported).toBe(true);
    expect(verify('Only 2\n3 left', { values: [23] }).supported).toBe(false);
    expect(verify('Only 2\u093e3 left', { values: [2, 3] }).supported).toBe(true);
  });
});

describe('verify — the wording layer', () => {
  it('rejects a claim with no value to check', () => {
    const result = verify('Selling fast', NOTHING);
    expect(result.supported).toBe(false);
    expect(result.wording.supported).toBe(false);
    expect(result.wording.findings).toEqual([
      {
        layer: 'wording',
        token: 'selling fast',
        reason:
          'wording: "selling fast" is a claim with no value to check, caught by a best-effort denylist',
      },
    ]);
  });

  it('catches a claim across a hyphen and a line break', () => {
    expect(verify('a best-selling shoe', NOTHING).wording.supported).toBe(false);
    expect(verify('selling\nfast', NOTHING).wording.supported).toBe(false);
  });

  it('catches a claim across a fullwidth hyphen, which is only a hyphen once folded', () => {
    expect(verify('a best\uFF0Dselling shoe', NOTHING).wording.supported).toBe(false);
  });

  it('tidies tabs, curly apostrophes, underscores and Unicode dashes in the text it screens', () => {
    for (const text of ['in\tstock', 'don\u2019t miss out', 'next_day', 'best\u2010seller']) {
      expect(verify(text, NOTHING).wording.supported, text).toBe(false);
    }
  });

  it('catches a custom phrase with a mark between two letters that join', () => {
    const phrase = '\u1100\u0301\u1161';
    expect(verify(phrase, { values: [], bannedPhrases: [phrase] }).wording.supported).toBe(false);
  });

  it('catches a phrase off the built-in list written into ordinary copy', () => {
    expect(tokensOf(verify('Sorry, this one is out of stock.', NOTHING).wording.findings)).toEqual([
      'out of stock',
    ]);
  });

  it('catches both claims in the demo recording', () => {
    const held = "Four packs, ordered by how well they've held up for other shoppers.";
    const picks = 'The first two are the strongest all-round picks.';

    expect(tokensOf(verify(held, NOTHING).wording.findings)).toEqual(['other shoppers']);
    expect(tokensOf(verify(picks, NOTHING).wording.findings)).toEqual(['strongest all round pick']);
  });

  it('catches the US spelling of the strongest all-round pick', () => {
    const picks = 'The first two are the strongest all-around picks.';

    expect(tokensOf(verify(picks, NOTHING).wording.findings)).toEqual([
      'strongest all around pick',
    ]);
  });

  it('leaves an all-round pick that ranks nothing alone', () => {
    expect(verify('A good all-round pick for day hikes.', NOTHING).wording.supported).toBe(true);
  });

  it('catches the near-misses a reworded denylist entry used to walk past', () => {
    const rewordings = [
      'Ships free.',
      'Going fast.',
      'Stock is running low.',
      'Price just dropped.',
      'Our most popular pick.',
      'Rated highest in its class.',
      'Or your money back.',
      'Arrives tomorrow.',
      'Extra discounts on every pair',
    ];
    for (const text of rewordings) {
      expect(verify(text, NOTHING).wording.supported, text).toBe(false);
    }
  });

  it('catches a claim an invisible or look-alike character was dropped into', () => {
    expect(verify('F\u00adree delivery', NOTHING).wording.supported).toBe(false);
    expect(verify('in\u200bstock now', NOTHING).wording.supported).toBe(false);
    expect(verify('In stоck now', NOTHING).wording.supported).toBe(false);
    expect(verify('Frеe delivery', NOTHING).wording.supported).toBe(false);
  });

  it('catches a claim a variation selector was dropped into', () => {
    expect(verify('fr️ee shipping', NOTHING).wording.supported).toBe(false);
    expect(verify('sel︀ling fast', NOTHING).wording.supported).toBe(false);
    expect(verify('in st͏ock now', NOTHING).wording.supported).toBe(false);
  });

  it('catches a claim a combining mark or a control character was dropped into', () => {
    expect(verify('Order today and get fr̅ee shipping', NOTHING).wording.supported).toBe(false);
    expect(verify('Get fr̲ee shipping', NOTHING).wording.supported).toBe(false);
    expect(tokensOf(verify('Hurry, s̃old out', NOTHING).wording.findings)).toContain('sold out');
    expect(verify('fr\u0008ee shipping on all orders', NOTHING).wording.supported).toBe(false);
  });

  it('catches a phrase spelled with Greek capitals that look like Latin ones', () => {
    for (const text of [
      'I\u039D STOCK',
      '\u0397URRY',
      '\u039CONEY BACK',
      '\u0392ARGAIN',
      'I\u039D STO\u03F9K',
      'I\u{1D6B4} STOCK',
    ]) {
      expect(verify(text, NOTHING).wording.supported, text).toBe(false);
    }
  });

  it('catches a phrase spelled with the rarer look-alike capitals', () => {
    for (const text of ['LO\u0460 STOCK', 'GOING \u03D8UICK', 'IN STOC\u03CF', 'IN S\u0372OCK']) {
      expect(verify(text, NOTHING).wording.supported, text).toBe(false);
    }
  });

  it('catches a palochka written for an l beside a Greek capital', () => {
    expect(verify('se\u04C0\u04C0i\u039Dg fast', NOTHING).wording.supported).toBe(false);
  });

  it('reads that palochka as an l for an allowance too', () => {
    const facts = { values: [], allowedPhrases: ['last few miles'] };
    expect(verify('the \u04C0ast few \u039Ciles', facts).wording.supported).toBe(true);
  });

  it('leaves honest copy with a palochka and a Greek capital alone', () => {
    expect(verify('\u04C0\u039D YOUR SIZE', NOTHING).wording.supported).toBe(true);
  });

  it('still checks the by-case and by-look readings when there is a palochka one', () => {
    expect(verify('\u04C0\u039D STOCK', NOTHING).wording.supported).toBe(false);
    expect(verify('SO\u04C0D O\u03A5T', NOTHING).wording.supported).toBe(false);
  });

  it('lets an allowed phrase in capitals stand behind the banned one inside it', () => {
    const facts = {
      values: [],
      bannedPhrases: ['жеңілдік'],
      allowedPhrases: ['жеңілдік түрлері'],
    };
    expect(verify('ЖЕҢІЛДІК ТҮРЛЕРІ', facts).wording.supported).toBe(true);
  });

  it('catches a generic environmental claim', () => {
    for (const text of [
      'Eco-friendly and light',
      'Carbon neutral shipping',
      'A sustainable pick',
    ]) {
      expect(verify(text, NOTHING).wording.supported, text).toBe(false);
    }
  });

  it('leaves the colour green alone', () => {
    expect(verify('A green trail shoe', NOTHING).wording.supported).toBe(true);
  });

  it('catches social proof and a countdown nobody can back', () => {
    for (const text of ['Others are looking at this right now', 'Trending now', 'Ends tonight']) {
      expect(verify(text, NOTHING).wording.supported, text).toBe(false);
    }
  });

  it('takes a phrase the host added for their own language', () => {
    const facts = { values: [], bannedPhrases: ['nur noch'] };
    expect(verify('Nur noch wenige', facts).wording.supported).toBe(false);
    expect(verify('Nur noch wenige', NOTHING).wording.supported).toBe(true);
  });

  it('holds a host phrase against the registers their own language writes it in', () => {
    expect(
      verify('ÜCRETSİZ KARGO', { values: [], bannedPhrases: ['ücretsiz kargo'] }).wording.supported,
    ).toBe(false);
    expect(
      verify('U\u0301ltimas unidades', { values: [], bannedPhrases: ['últimas unidades'] }).wording
        .supported,
    ).toBe(false);
    expect(verify('送料 無料', { values: [], bannedPhrases: ['送料無料'] }).wording.supported).toBe(
      false,
    );
    expect(
      verify('شحن\u200fمجاني', { values: [], bannedPhrases: ['شحن مجاني'] }).wording.supported,
    ).toBe(false);
    expect(
      verify('Τιμή ευκαιρίας', { values: [], bannedPhrases: ['ευκαιρία'] }).wording.supported,
    ).toBe(false);
    expect(
      verify('ΤΙΜΗ ΕΥΚΑΙΡΙΑΣ', { values: [], bannedPhrases: ['ευκαιρία'] }).wording.supported,
    ).toBe(false);
    expect(
      verify('БҮГІН ҒАНА', { values: [], bannedPhrases: ['бүгін ғана'] }).wording.supported,
    ).toBe(false);
  });

  it('leaves ordinary Greek copy alone', () => {
    expect(verify('Άνετο και ελαφρύ για μεγάλες διαδρομές', NOTHING).wording.supported).toBe(true);
    expect(
      verify('Ο ΚΑΙΡΟΣ ΕΙΝΑΙ ΚΑΛΟΣ', { values: [], bannedPhrases: ['ευκαιρία'] }).wording.supported,
    ).toBe(true);
  });

  it('holds a Greek phrase that ends on an accented vowel to the whole-word rule', () => {
    const text = 'Φθηνότερο από ποτέ';
    expect(verify(text, { values: [], bannedPhrases: ['φθηνό'] }).wording.supported).toBe(true);
    expect(
      verify(text, { values: [], bannedPhrases: ['φθηνό', 'φθηνότερο'] }).wording.supported,
    ).toBe(false);
  });

  it('keeps the built-in list when the host adds one', () => {
    expect(verify('selling fast', { values: [], bannedPhrases: ['nur noch'] }).supported).toBe(
      false,
    );
  });

  it('normalises a phrase the host added', () => {
    const facts = { values: [], bannedPhrases: ['NUR-NOCH'] };
    expect(verify('Nur noch wenige', facts).wording.supported).toBe(false);
  });

  it('forgives a phrase the host stands behind, so a true statement can be published', () => {
    const facts = { values: [12], allowedPhrases: ['free shipping', 'in stock'] };
    expect(verify('Free shipping on orders over $12.', facts).supported).toBe(true);
    expect(verify('12 in stock.', facts).supported).toBe(true);
    expect(verify('Free shipping on orders over $12.', { values: [12] }).supported).toBe(false);
  });

  it('lets the allowance win over a phrase the host also added', () => {
    const facts = { values: [], bannedPhrases: ['in stock'], allowedPhrases: ['in stock'] };
    expect(verify('In stock', facts).wording.supported).toBe(true);
  });

  it('counts the phrases it screened against', () => {
    const plain = verify('anything', NOTHING).wording.checked;
    const added = verify('anything', { values: [], bannedPhrases: ['nur noch'] }).wording.checked;
    const dropped = verify('anything', { values: [], allowedPhrases: ['in stock'] }).wording
      .checked;
    expect(plain).toBeGreaterThan(20);
    expect(added).toBe(plain + 1);
    expect(dropped).toBe(plain);
  });

  it('ignores a host phrase that normalises to nothing', () => {
    const blank = verify('anything', { values: [], bannedPhrases: ['   '] }).wording.checked;
    expect(blank).toBe(verify('anything', NOTHING).wording.checked);
  });

  it('calls the wording layer best-effort, because that is what it is', () => {
    expect(verify('anything', NOTHING).wording.strength).toBe('best-effort');
  });

  it('reports the two layers apart', () => {
    const result = verify('Selling fast, only 2 left', NOTHING);
    expect(tokensOf(result.quantity.findings)).toEqual(['2']);
    expect(tokensOf(result.wording.findings)).toEqual(['selling fast']);
  });

  it('passes wording that claims nothing', () => {
    expect(verify('Built for long days on the trail', NOTHING).wording.supported).toBe(true);
  });
});

describe('verify — allowedPhrases', () => {
  const NESTED: [string, string][] = [
    ['best seller', 'One of our best sellers.'],
    ['best selling', 'A best selling shoe.'],
    ['bestseller', 'A bestseller here.'],
    ['bestselling', 'A bestselling shoe.'],
    ['back in stock', 'Back in stock today.'],
    ['almost sold out', 'Almost sold out now.'],
    ['nearly sold out', 'Nearly sold out now.'],
  ];

  it('forgives a phrase another listed phrase sits inside', () => {
    for (const [allowed, text] of NESTED) {
      const result = verify(text, { values: [], allowedPhrases: [allowed] });
      expect(tokensOf(result.wording.findings), `${allowed} in "${text}"`).toEqual([]);
    }
  });

  it('allows every phrase on the built-in list, one at a time', () => {
    for (const phrase of BANNED_PHRASES) {
      const text = `We say: ${phrase}.`;
      const result = verify(text, { values: [], allowedPhrases: [phrase] });
      expect(tokensOf(result.wording.findings), phrase).toEqual([]);
    }
  });

  it('forgives only where the allowed wording actually appears', () => {
    const facts = { values: [2], allowedPhrases: ['back in stock'] };
    expect(tokensOf(verify('Only 2 in stock, selling fast', facts).wording.findings)).toEqual([
      'in stock',
      'selling fast',
    ]);
  });

  it('forgives one hit and still reports the same phrase elsewhere', () => {
    const facts = { values: [], allowedPhrases: ['back in stock'] };
    const result = verify('Back in stock. Also in stock elsewhere.', facts);
    expect(tokensOf(result.wording.findings)).toEqual(['in stock']);
  });

  it('forgives inwards and never outwards', () => {
    expect(
      tokensOf(
        verify('Back in stock', { values: [], allowedPhrases: ['in stock'] }).wording.findings,
      ),
    ).toEqual(['back in stock']);
    expect(
      tokensOf(
        verify('Almost sold out', { values: [], allowedPhrases: ['sold out'] }).wording.findings,
      ),
    ).toEqual(['almost sold out']);
  });

  it('does not let two allowances compose into a phrase neither one carries', () => {
    const facts = { values: [], allowedPhrases: ['sold', 'out'] };
    expect(tokensOf(verify('sold out', facts).wording.findings)).toEqual(['sold out']);
  });

  it('does not join two allowances that abut in the text', () => {
    const facts = { values: [], allowedPhrases: ['back in', 'stock'] };
    expect(tokensOf(verify('Back in stock', facts).wording.findings)).toEqual([
      'in stock',
      'back in stock',
    ]);
  });

  it('does not mint a claim the text never made by blanking out the allowed run', () => {
    const facts = { values: [], allowedPhrases: ['in stock'] };
    expect(tokensOf(verify('free in stock shipping', facts).wording.findings)).toEqual([]);
  });

  it('normalises an allowance the same way it normalises everything else', () => {
    const written = ['BACK IN STOCK', 'Back-In-Stock', '  back in stock  ', 'back in stоck'];
    for (const phrase of written) {
      const result = verify('Back in stock today', { values: [], allowedPhrases: [phrase] });
      expect(tokensOf(result.wording.findings), phrase).toEqual([]);
    }
  });

  it('strips a byte-order mark before tidying, so it cannot end an allowance the way a space would', () => {
    const facts = { values: [], allowedPhrases: ['sustainable pace'] };
    expect(verify('A sustainable pace\uFEFFr', facts).wording.supported).toBe(false);
  });

  it('ignores an allowance that normalises to nothing', () => {
    const result = verify('on sale now', { values: [], allowedPhrases: ['   '] });
    expect(tokensOf(result.wording.findings)).toEqual(['sale']);
    expect(result.wording.checked).toBe(BANNED_PHRASES.length);
  });

  it('is the way out of the negation hole the README names', () => {
    const facts = { values: [], allowedPhrases: ['no sale'] };
    expect(tokensOf(verify('there is no sale on this product', facts).wording.findings)).toEqual(
      [],
    );
    expect(
      tokensOf(verify('there is no sale here, but a sale there', facts).wording.findings),
    ).toEqual(['sale']);
  });

  it('does not reach across a line break to forgive a claim standing on its own', () => {
    const cases: [string, string, string][] = [
      [
        'We do not offer\n\n---\n\nFree shipping on every order.',
        'we do not offer free shipping',
        'free shipping',
      ],
      [
        'This item is not\n\n---\n\nIn stock at our Leeds shop.',
        'this item is not in stock',
        'in stock',
      ],
      ['- Coupon needed: no\n- Sale prices on every size.', 'no sale', 'sale'],
      [
        'Free shipping\n\n---\n\nover $75 we add a gift box.',
        'free shipping over $75',
        'free shipping',
      ],
      [
        'We do not offer\u2028Free shipping on every order.',
        'we do not offer free shipping',
        'free shipping',
      ],
    ];

    for (const [text, allowed, caught] of cases) {
      const result = verify(text, { values: [40, 75], allowedPhrases: [allowed] });
      expect(tokensOf(result.wording.findings), text).toContain(caught);
    }
  });

  it('still forgives the same wording when it sits on one line', () => {
    const facts = { values: [40], allowedPhrases: ['we do not offer free shipping'] };
    const text = 'We do not offer free shipping on every order under $40.';
    expect(tokensOf(verify(text, facts).wording.findings)).toEqual([]);
  });

  it('still reads a banned phrase straight through the break it will not forgive', () => {
    expect(tokensOf(verify('Free\n\nshipping on every order', NOTHING).wording.findings)).toEqual([
      'free shipping',
    ]);
  });
});

describe('verifyFields', () => {
  it('verifies every field against one set of facts', () => {
    const result = verifyFields(
      { headline: 'Yours for $39', badge: 'Only 2 left' },
      { values: [39] },
    );

    expect(result.supported).toBe(false);
    expect(result.fields).toHaveLength(2);
    expect(result.fields[0]?.field).toBe('headline');
    expect(result.fields[0]?.result.supported).toBe(true);
    expect(result.fields[1]?.field).toBe('badge');
    expect(tokensOf(result.fields[1]?.result.quantity.findings ?? [])).toEqual(['2']);
  });

  it('is supported only when every field is', () => {
    const facts = { values: [39] };
    expect(verifyFields({ a: '$39', b: 'thirty nine' }, facts).supported).toBe(true);
    expect(verifyFields({ a: '$39', b: '$40' }, facts).supported).toBe(false);
  });

  it('catches a claim split across two fields of the same card', () => {
    const result = verifyFields(
      { badge: 'Free', deliveryLine: 'delivery on every order', price: '$39' },
      { values: [39] },
    );

    expect(result.supported).toBe(false);
    expect(result.fields[0]?.result.supported).toBe(true);
    expect(tokensOf(result.acrossFields.findings)).toEqual(['free delivery']);
  });

  it('honours an allowance across the joined fields', () => {
    const facts = { values: [], allowedPhrases: ['free shipping'] };
    const joined = verifyFields({ a: 'Free', b: 'shipping on every order' }, facts);
    expect(tokensOf(joined.acrossFields.findings)).toEqual([]);
    expect(joined.supported).toBe(true);

    const split = verifyFields(
      { a: 'Back in stock', b: 'In stock now' },
      { values: [], allowedPhrases: ['back in stock'] },
    );
    expect(tokensOf(split.acrossFields.findings)).toEqual(['in stock']);
    expect(split.supported).toBe(false);
  });

  it('calls the across-fields read best-effort, because it is the wording layer', () => {
    const result = verifyFields({ a: 'Built for long days' }, NOTHING);
    expect(result.acrossFields.strength).toBe('best-effort');
    expect(result.acrossFields.supported).toBe(true);
  });

  it('is supported when there is nothing to verify', () => {
    const result = verifyFields({}, NOTHING);
    expect(result.supported).toBe(true);
    expect(result.fields).toEqual([]);
    expect(result.acrossFields.findings).toEqual([]);
  });
});

describe('verify — what it does not catch, proved to still not catch it', () => {
  it('passes a number written as a word', () => {
    expect(verify('Only two left.', { values: [12] }).supported).toBe(true);
    expect(verify('残り二点', { values: [12] }).supported).toBe(true);
  });

  it('passes a real number used for something else entirely', () => {
    expect(verify('39 sold in the last hour.', { values: ['$39.00'] }).supported).toBe(true);
    expect(verify('Was $2,199. Now $129.', { values: ['$129.00', 'SKU AT-2199'] }).supported).toBe(
      true,
    );
  });

  it('passes the wrong currency on a right number', () => {
    expect(verify('￥39.99', { values: ['$39.99'] }).supported).toBe(true);
  });

  it('passes a magnitude written as a word in any language', () => {
    expect(verify('4,8 Millionen verkauft', { values: [4.8] }).supported).toBe(true);
  });

  it('passes a claim in a language the wording layer was never given', () => {
    expect(verify('Livraison offerte', NOTHING).supported).toBe(true);
    expect(verify('Gratis Versand', NOTHING).supported).toBe(true);
  });

  it('passes a character that folds into the wording the host allowed', () => {
    const facts = { values: [], allowedPhrases: ['no sale'] };
    expect(verify('№ SALE - EVERYTHING MUST GO', facts).wording.supported).toBe(true);
    expect(verify('ⁿᵒ SALE ON EVERYTHING', facts).wording.supported).toBe(true);
  });
});

describe('verify — footnote and trademark markers glued to a phrase', () => {
  it.each([
    ['a superscript Latin footnote letter', 'FREE SHIPPINGᵃ see terms', 'free shipping'],
    ['a superscript digit footnote', 'IN STOCK¹ at our warehouse', 'in stock'],
    ['a subscript digit footnote', 'SALE₂ this weekend', 'sale'],
    ['a trademark sign', 'BEST SELLER™ this winter', 'best seller'],
    ['a service mark sign', 'TOP RATED℠ by hikers', 'top rated'],
    ['a masculine ordinal indicator', 'BEST SELLERº in packs', 'best seller'],
    ['a feminine ordinal indicator', 'HALF PRICEª today', 'half price'],
    ['a run of footnote letters', 'SALEᵃᵇ this weekend', 'sale'],
    ['footnote letters right before Japanese', 'SALEᵃᵇ開催中', 'sale'],
    ['one footnote letter right before Japanese', 'FREE SHIPPINGᵃ送料無料', 'free shipping'],
    ['footnote letters right before Cyrillic', 'SALEᵃᵇдля всех', 'sale'],
    ['superscripts spelling part of the claim itself', 'FRᴱᴱ SHIPPING', 'free shipping'],
    ['a mid-word modifier letter used as a lookalike', 'in stᵒck now', 'in stock'],
    ['a trailing modifier letter completing the word itself', 'in stocᵏ now', 'in stock'],
  ])('catches a claim carrying %s', (_label, text, expectedToken) => {
    const result = verify(text, NOTHING);
    expect(result.wording.supported).toBe(false);
    expect(tokensOf(result.wording.findings)).toContain(expectedToken);
  });

  it('keeps allowance alignment when a lookalike reading and a footnote reading combine', () => {
    const facts = { values: [], allowedPhrases: ['does not feel cheap'] };
    expect(verify('DOES \u039DOT FEEL CHEAPᵃ', facts).wording.supported).toBe(true);
  });

  it('does not split a run of modifier letters in the middle of a word', () => {
    expect(verify('saleᵃᵇle boots', NOTHING).wording.supported).toBe(true);
    expect(verify('saleªᵇle boots', NOTHING).wording.supported).toBe(true);
  });

  it('still leaves ordinary affixed words and CJK prolonged marks alone', () => {
    expect(verify('saleable gear with a freeshippingpolicy', NOTHING).wording.supported).toBe(true);
    expect(verify('a cheapskate buy at wholesale', NOTHING).wording.supported).toBe(true);
    expect(
      verify('冬物セール開催', { values: [], bannedPhrases: ['セール'] }).wording.supported,
    ).toBe(false);
  });
});

describe('verify — what it over-rejects, proved to still over-reject it', () => {
  it('rejects a fact written back in the exponent notation it arrived in', () => {
    expect(verify('1e-7 mol per litre', { values: [1e-7] }).quantity.supported).toBe(false);
    expect(verify('0.0000001 mol per litre', { values: [1e-7] }).quantity.supported).toBe(true);
  });
});
