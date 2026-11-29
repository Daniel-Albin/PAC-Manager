// Password generation and strength estimation. Uses crypto.getRandomValues only.

const WORDS = [...new Set((
  "able acid aged also apex arch area army atom aunt away axis baby back bake ball band bank barn base bath " +
  "beam bean bear beef bell belt bend best bike bird bite blue boat body bold bolt bone book boot born boss " +
  "bowl brag brim bulb bull bump burn bush busy cabin cable cake calm camp cane cape card care cart case cash " +
  "cave cell chef chip city clam clay clip club coal coat code coin cold comb cone cook cool copy cord core " +
  "corn cove crab crew crop crow cube curl cute dame dart dash dawn deal deck deer desk dial dice dish dock " +
  "dome door dove down drum duck dune dust duty each eagle earn east easy echo edge epic even exit face fact " +
  "fair fame farm fast fawn fern figs film fine fire firm fish five flag flat flex flip foam fold folk fond " +
  "font food fork form fort four fowl free frog fuel full fund gala game gate gear gift glad glow glue goal " +
  "goat gold golf good gown grab gray grid grin grip gulf gust hail half hall halo hand harp hawk heat herb " +
  "hero hike hill hint hive hold home hood hook hope horn host hour huge hump hunt icon idea inch iris iron " +
  "item jade jazz jeep jest jolt judo july jump june jury keen kelp kept kite kiwi knee knit knob knot lace " +
  "lake lamb lamp land lane lark last lava lawn lead leaf lean left lens life lift lime line link lion list " +
  "loaf loft logo long loop lord loud love luck lush made mail main malt mane many maple mark mask mast meal " +
  "melt menu mild milk mill mint mist mode mole moon moss most moth move much mule muse nail navy neat neck " +
  "nest news next nice nine noon norm nose note oak oasis oath oboe open oval oven over owl pace pack page " +
  "palm park part path peak pear pine pink pipe plan play plum poem poet pole pond pony pool port pose pour " +
  "puma quiz race rack raft rain ramp rank read reef rice ride ring ripe rise road robe rock roof room root " +
  "rope rose ruby rule safe saga sage sail salt sand sash seal seed shoe shop silk sing site skip sled slim " +
  "slow snow soap sock sofa soil song soup spin spot star stem step stew suit sung swan swim tail tale tall " +
  "tame tape task team teal tent term tide tile time tint tiny toad tone tool tour town tram tree trim trio " +
  "tuba tune twin unit vase vast veil vent verb vest view vine visa void volt vote wade wage wake walk wall " +
  "wand warm wave wax week well west whip wick wide wild wind wing wise wish wolf wood wool word work wren " +
  "yard yarn year yell yoga yolk zeal zero zinc zone zoom acorn amber angel apple arrow badge bagel basil " +
  "beach berry blaze bloom board brave bread brick brook brush cactus candy canoe cedar chalk charm cherry " +
  "chess cider cliff cloud clover cobra cocoa comet coral couch crane crisp crown daisy delta denim diner " +
  "ember fable feast fiber flame flute frost fudge giant ginger glide globe grape grove guide harbor hazel " +
  "honey igloo ivory jelly jewel juice koala ladle latte lemon lilac llama lotus lucky mango maple marble " +
  "medal melon metro mocha motor mural noble north novel ocean olive opera orbit otter panda paper pasta " +
  "peach pearl pecan pepper piano pilot pixel plaza polar prism quail quilt radar raven relay ridge river " +
  "robin rocket royal salad salsa scarf shell sierra solar spark spice spoon squid stone storm sugar sunny " +
  "swift table tango tiger toast topaz torch tulip ultra unity valley velvet violet vivid wafer waltz whale " +
  "willow zebra"
).split(" "))];

const SETS = {
  lower: "abcdefghijkmnopqrstuvwxyz",
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
  digits: "23456789",
  symbols: "!@#$%^&*-_=+?",
};

function randInt(max) {
  // Rejection sampling for an unbiased integer in [0, max).
  const limit = Math.floor(0x1_0000_0000 / max) * max;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % max;
}

const pick = (s) => s[randInt(s.length)];

export function generatePassword({ length = 20, digits = true, symbols = true } = {}) {
  const required = [SETS.lower, SETS.upper];
  if (digits) required.push(SETS.digits);
  if (symbols) required.push(SETS.symbols);
  const pool = required.join("");
  const chars = required.map(pick);
  while (chars.length < length) chars.push(pick(pool));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export function generatePassphrase({ words = 4, separator = "-", capitalize = true, number = true } = {}) {
  const list = Array.from({ length: words }, () => {
    const w = pick(WORDS);
    return capitalize ? w[0].toUpperCase() + w.slice(1) : w;
  });
  if (number) list[randInt(list.length)] += randInt(10);
  return list.join(separator);
}

// ---------------------------------------------------------------- strength

const COMMON = new Set((
  "password 123456 12345678 qwerty abc123 111111 123123 letmein welcome monkey dragon football baseball " +
  "iloveyou admin login princess sunshine master shadow trustno1 passw0rd password1 123456789 1234567890 " +
  "000000 superman batman michael jennifer hunter killer starwars whatever freedom computer secret summer " +
  "winter spring autumn charlie jordan pepper ginger hello cheese family flower soccer hockey"
).split(" "));

const SEQUENCES = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiopasdfghjklzxcvbnm"];

export function estimateStrength(password) {
  if (!password) return { score: 0, label: "", bits: 0 };
  const lower = password.toLowerCase();
  let pool = 0;
  if (/[a-z]/.test(password)) pool += 26;
  if (/[A-Z]/.test(password)) pool += 26;
  if (/\d/.test(password)) pool += 10;
  if (/[^A-Za-z0-9]/.test(password)) pool += 33;

  // Count "effective" length: collapse repeats and sequential runs.
  let effective = 0;
  for (let i = 0; i < password.length; i++) {
    const prev = lower[i - 1], cur = lower[i];
    const inSeq = prev && SEQUENCES.some((s) => s.includes(prev + cur) || s.includes(cur + prev));
    effective += prev === cur || inSeq ? 0.25 : 1;
  }
  let bits = effective * Math.log2(Math.max(pool, 1));

  // Passphrases: credit words from our list as ~9 bits each, not per character.
  const parts = lower.split(/[^a-z]+/).filter(Boolean);
  if (parts.length >= 3 && parts.every((p) => WORDS.includes(p))) {
    bits = Math.max(bits * 0.55, parts.length * Math.log2(WORDS.length) + 4);
  }

  const stripped = lower.replace(/[^a-z]/g, "");
  if (COMMON.has(lower) || COMMON.has(stripped)) bits = Math.min(bits, 10);
  else if ([...COMMON].some((w) => w.length > 4 && lower.includes(w))) bits *= 0.6;
  if (/(19|20)\d\d/.test(password)) bits -= 6;

  const score = bits < 28 ? 0 : bits < 40 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  const label = ["Very weak", "Weak", "Fair", "Strong", "Excellent"][score];
  return { score, label, bits: Math.round(bits) };
}
