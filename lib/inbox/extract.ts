// Turns a Messenger conversation into draft orders with plain rules (no AI).
//
// An order starts where the customer sends a phone number. Its date is the
// Dhaka day of that message, unless the page later sends a date tag such as
// "#27nov" (or "order placed 27 Nov"), which moves it to that date. Name,
// address, size and product are then read from the messages around it, in
// whatever order the customer sent them.

export type ChatMessage = {
  id: string;
  at: string;              // ISO timestamp
  fromPage: boolean;
  text: string;
  images: string[];
  links: { url: string; name?: string }[];
};

export type CatalogVariation = { id: number; size: string; price: number; inStock: boolean; stock: number | null };
export type CatalogProduct = {
  id: number;
  name: string;            // e.g. "Hazel | Zipper Jacket"
  slug: string;
  price: number;
  inStock: boolean;
  image?: string | null;
  variations: CatalogVariation[];
};

export type DraftLine = {
  product: string;
  productId?: number;
  variationId?: number;
  size?: string;
  qty: number;
  price: number;
};

export type OrderCandidate = {
  orderDate: string;       // YYYY-MM-DD, Dhaka
  dateSource: 'auto' | 'tag';
  detailsAt: string | null;
  name: string;
  phone: string;
  address: string;
  city: string;
  email: string;
  deliveryCharge: number;  // 80 inside Dhaka, 130 outside, 0 = couldn't tell
  items: DraftLine[];
  notes: string[];
  excerpt: ChatMessage[];
};

// ── Dates ────────────────────────────────────────────────────────────────────

const DHAKA_OFFSET_MS = 6 * 3600_000;

export function dhakaDay(iso: string): string {
  return new Date(new Date(iso).getTime() + DHAKA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Start of a Dhaka calendar day as a UTC Date. */
export function dhakaDayStart(day: string): Date {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() - DHAKA_OFFSET_MS);
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_RE = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';

const MAX_FUTURE_LABEL_MS = 30 * 24 * 3600_000;

function pickYear(month: number, day: number, sentAt: string): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const sent = new Date(sentAt).getTime();
  const y = new Date(sentAt).getUTCFullYear();
  let best: string | null = null, bestGap = Infinity;
  for (const year of [y - 1, y, y + 1]) {
    const d = new Date(Date.UTC(year, month - 1, day));
    if (d.getUTCMonth() !== month - 1) continue;   // e.g. 31 Nov
    if (d.getTime() - sent > MAX_FUTURE_LABEL_MS) continue;
    const gap = Math.abs(d.getTime() - sent);
    if (gap < bestGap) { bestGap = gap; best = d.toISOString().slice(0, 10); }
  }
  return best;
}

function parseDateText(s: string, sentAt: string): string | null {
  let m = s.match(new RegExp(`^(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-./]*${MONTH_RE}$`, 'i'));
  if (m) return pickYear(MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, Number(m[1]), sentAt);
  m = s.match(new RegExp(`^${MONTH_RE}[\\s\\-./]*(\\d{1,2})(?:st|nd|rd|th)?$`, 'i'));
  if (m) return pickYear(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, Number(m[2]), sentAt);
  m = s.match(/^(\d{1,2})[\-./](\d{1,2})$/);                 // 27/11 = day/month
  if (m) return pickYear(Number(m[2]), Number(m[1]), sentAt);
  return null;
}

const DATE_TOKEN = `(\\d{1,2}(?:st|nd|rd|th)?[\\s\\-./]*${MONTH_RE}|${MONTH_RE}[\\s\\-./]*\\d{1,2}(?:st|nd|rd|th)?|\\d{1,2}[\\-./]\\d{1,2})`;
const HASH_TAG_RE = new RegExp(`#\\s?${DATE_TOKEN}(?![\\w/])`, 'i');
const PHRASE_TAG_RE = new RegExp(`order\\s+(?:is\\s+)?(?:placed|confirmed|confirm)\\b[^\\n]{0,12}?${DATE_TOKEN}(?![\\w/])`, 'i');

/** The date a page message tags its chat with, if any: "#27nov", "#27 Nov", "#27/11", "Order placed – 27 Nov". */
export function parseDateTag(text: string, sentAt: string): string | null {
  const m = text.match(HASH_TAG_RE) || text.match(PHRASE_TAG_RE);
  return m ? parseDateText(m[1].trim(), sentAt) : null;
}

// ── Phones, emails ───────────────────────────────────────────────────────────

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';
export function toAsciiDigits(s: string): string {
  return s.replace(/[০-৯]/g, (d) => String(BN_DIGITS.indexOf(d)));
}

const PHONE_RE = /(?<![\d])(?:\+?\s?88[\s-]?)?0?1[3-9](?:[\s-]?\d){8}(?![\d])/g;

export function normalisePhone(raw: string): string | null {
  let d = toAsciiDigits(raw).replace(/\D/g, '');
  if (d.startsWith('88') && d.length === 13) d = d.slice(2);
  if (d.length === 10 && d.startsWith('1')) d = `0${d}`;
  return /^01[3-9]\d{8}$/.test(d) ? d : null;
}

export function findPhones(text: string): string[] {
  const out: string[] = [];
  for (const m of toAsciiDigits(text).matchAll(PHONE_RE)) {
    const p = normalisePhone(m[0]);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

const EMAIL_RE = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

/** "Bkash- 017…", "trx id …": a payment number, not the customer's contact number. */
const PAYMENT_LINE = /\b(bkash|bksh|bikash|nagad|rocket|upay|trx|txn|transaction|send ?money|sent from|payment)\b|বিকাশ|নগদ/i;

/** Contact numbers in a message, skipping lines that are about payments. */
export function contactPhones(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    if (PAYMENT_LINE.test(line) && !/\b(contact|phone|mobile|number)\b/i.test(line.replace(PAYMENT_LINE, ''))) continue;
    for (const p of findPhones(line)) if (!out.includes(p)) out.push(p);
  }
  return out;
}

// ── Places ───────────────────────────────────────────────────────────────────

const DISTRICTS = [
  'Bagerhat', 'Bandarban', 'Barguna', 'Barishal', 'Barisal', 'Bhola', 'Bogura', 'Bogra', 'Brahmanbaria', 'Chandpur',
  'Chapainawabganj', 'Chattogram', 'Chittagong', 'Ctg', 'Chuadanga', 'Cumilla', 'Comilla', "Cox's Bazar", 'Coxs Bazar', 'Cox Bazar',
  'Dinajpur', 'Faridpur', 'Feni', 'Gaibandha', 'Gazipur', 'Gopalganj', 'Habiganj', 'Jamalpur', 'Jashore', 'Jessore',
  'Jhalokati', 'Jhenaidah', 'Joypurhat', 'Khagrachari', 'Khulna', 'Kishoreganj', 'Kurigram', 'Kushtia', 'Lakshmipur',
  'Lalmonirhat', 'Madaripur', 'Magura', 'Manikganj', 'Meherpur', 'Moulvibazar', 'Munshiganj', 'Mymensingh', 'Naogaon',
  'Narail', 'Narayanganj', 'Narsingdi', 'Natore', 'Netrokona', 'Nilphamari', 'Noakhali', 'Pabna', 'Panchagarh',
  'Patuakhali', 'Pirojpur', 'Rajbari', 'Rajshahi', 'Rangamati', 'Rangpur', 'Satkhira', 'Shariatpur', 'Sherpur',
  'Sirajganj', 'Sunamganj', 'Sylhet', 'Tangail', 'Thakurgaon',
];
const BN_DISTRICTS: Record<string, string> = {
  'গাজীপুর': 'Gazipur', 'নারায়ণগঞ্জ': 'Narayanganj', 'চট্টগ্রাম': 'Chattogram', 'কুমিল্লা': 'Cumilla', 'সিলেট': 'Sylhet',
  'রাজশাহী': 'Rajshahi', 'খুলনা': 'Khulna', 'বরিশাল': 'Barishal', 'রংপুর': 'Rangpur', 'ময়মনসিংহ': 'Mymensingh',
  'মানিকগঞ্জ': 'Manikganj', 'মুন্সীগঞ্জ': 'Munshiganj', 'মুন্সিগঞ্জ': 'Munshiganj', 'নরসিংদী': 'Narsingdi', 'টাঙ্গাইল': 'Tangail',
  'ফেনী': 'Feni', 'নোয়াখালী': 'Noakhali', 'বগুড়া': 'Bogura', 'যশোর': 'Jashore', 'কক্সবাজার': "Cox's Bazar",
  'ফরিদপুর': 'Faridpur', 'দিনাজপুর': 'Dinajpur', 'পাবনা': 'Pabna', 'কুষ্টিয়া': 'Kushtia', 'চাঁদপুর': 'Chandpur',
  'ব্রাহ্মণবাড়িয়া': 'Brahmanbaria', 'কিশোরগঞ্জ': 'Kishoreganj', 'জামালপুর': 'Jamalpur', 'নেত্রকোনা': 'Netrokona',
};
const DHAKA_AREAS = [
  'mirpur', 'uttara', 'dhanmondi', 'gulshan', 'banani', 'mohammadpur', 'motijheel', 'badda', 'rampura', 'bashundhara',
  'baridhara', 'khilgaon', 'malibagh', 'mogbazar', 'moghbazar', 'tejgaon', 'farmgate', 'lalbagh', 'azimpur', 'jatrabari',
  'demra', 'shyamoli', 'adabor', 'kafrul', 'cantonment', 'pallabi', 'khilkhet', 'banasree', 'wari', 'shantinagar',
  'kalabagan', 'panthapath', 'hatirpool', 'lalmatia', 'mohakhali', 'niketon', 'nikunja', 'dakshinkhan', 'uttarkhan',
  'turag', 'hazaribagh', 'kamrangirchar', 'sutrapur', 'chawkbazar', 'bangshal', 'shahbag', 'ramna', 'paltan', 'kakrail',
  'basabo', 'bashabo', 'mugda', 'sabujbagh', 'kamalapur', 'gendaria', 'aftabnagar', 'merul', 'nadda', 'vatara', 'kuril',
  'ashkona', 'bakshibazar', 'agargaon', 'kawran bazar', 'karwan bazar', 'elephant road', 'new market', 'segunbagicha',
  'shewrapara', 'kazipara', 'monipur', 'pirerbag', 'rayer bazar', 'jigatola', 'shankar', 'mohakhali dohs', 'mirpur dohs',
];
const DHAKA_SUBURBS = ['savar', 'ashulia', 'keraniganj', 'dohar', 'nawabganj', 'dhamrai', 'tongi'];

const ADDRESS_WORDS = /\b(road|rd|street|st|lane|block|sector|avenue|ave|house|flat|floor|plot|holding|village|vill|thana|upazila|upozila|district|zilla|zila|para|nagar|bazar|bazaar|market|tower|mor|more|sadar|post|p\.?o|p\.?s|union|ward|colony|housing|bari|bari\b|goli|r\/a|c\/a|dohs|residential|area|hospital|college|school|mosque|masjid|near|opposite|beside|behind)\b|\d{4}\b|বাড়ি|বাসা|রোড|গ্রাম|থানা|জেলা|উপজেলা|পোস্ট|বাজার|ঢাকা|সদর/i;

function wordIn(text: string, word: string): boolean {
  return new RegExp(`(^|[^a-z])${word.toLowerCase().replace(/[.*+?^${}()|[\]\\']/g, '\\$&').replace(/\\'/g, "'?")}($|[^a-z])`, 'i').test(text);
}

export function placeOf(address: string): { city: string; deliveryCharge: number; note?: string } {
  const a = address.toLowerCase();
  const district = DISTRICTS.find((d) => wordIn(a, d)) ?? Object.entries(BN_DISTRICTS).find(([bn]) => address.includes(bn))?.[1];
  const suburb = DHAKA_SUBURBS.find((s) => wordIn(a, s));
  const dhaka = wordIn(a, 'dhaka') || address.includes('ঢাকা') || DHAKA_AREAS.some((s) => wordIn(a, s));
  if (district) return { city: district === 'Ctg' ? 'Chattogram' : district, deliveryCharge: 130 };
  if (suburb) {
    return { city: 'Dhaka', deliveryCharge: 130, note: `${suburb[0].toUpperCase()}${suburb.slice(1)} is a Dhaka suburb — check whether this is inside or outside Dhaka delivery.` };
  }
  if (dhaka) return { city: 'Dhaka', deliveryCharge: 80 };
  return { city: '', deliveryCharge: 0, note: "Couldn't tell from the address whether this is inside Dhaka — choose the delivery charge." };
}

// ── Sizes, quantity ──────────────────────────────────────────────────────────

const SIZE_WORD: Record<string, string> = {
  xs: 'XS', s: 'S', m: 'M', l: 'L', xl: 'XL', xxl: 'XXL', '2xl': 'XXL', xxxl: 'XXXL', '3xl': 'XXXL',
  small: 'S', medium: 'M', large: 'L', 'extra large': 'XL',
};
const SIZE_TOKEN = '(extra large|xxxl|3xl|xxl|2xl|xl|xs|small|medium|large|s|m|l)';
const SIZE_NEAR_WORD = new RegExp(`(?:\\b${SIZE_TOKEN}\\s*(?:size|saiz|সাইজ)\\b|\\b(?:size|saiz|সাইজ)\\s*(?:[:=\\-–]|is|hobe|ta|e)?\\s*${SIZE_TOKEN}\\b)`, 'gi');
const SIZE_ALONE = new RegExp(`^\\s*${SIZE_TOKEN}\\s*(?:ta|ti|e|hobe|nibo|den|dien|please|pls|lagbe|size)?\\s*[.!]*$`, 'i');
const PAGE_SIZE_ADVICE = new RegExp(`\\b(?:get|take|nite|niben|nin|recommend(?:ed)?|suggest(?:ed)?)\\s+(?:the\\s+)?${SIZE_TOKEN}\\b|\\b${SIZE_TOKEN}\\s+(?:size\\s+)?(?:will|would|should)\\s+(?:fit|be)`, 'i');

export function sizesIn(text: string): string[] {
  const out: string[] = [];
  const add = (t: string | undefined) => {
    const s = t && SIZE_WORD[t.toLowerCase()];
    if (s && !out.includes(s)) out.push(s);
  };
  for (const m of text.matchAll(SIZE_NEAR_WORD)) add(m[1] || m[2]);
  for (const line of text.split('\n')) {
    const m = line.match(SIZE_ALONE);
    if (m) add(m[1]);
  }
  return out;
}

const BN_NUM_WORDS: Record<string, number> = { dui: 2, duita: 2, duitai: 2, tin: 3, tinta: 3, char: 4, charta: 4 };
function quantityIn(text: string): number | null {
  const t = toAsciiDigits(text.toLowerCase());
  const m = t.match(/\b([2-9])\s*(?:ta|ti|pcs?|piece|pieces|টা|টি)\b(?!\s*(?:phone|number|num|no\b|nombor|din|day|bar|ghonta|hour|min))/);
  if (m) return Number(m[1]);
  const w = t.match(/\b(duitai|duita|dui ta|tinta|tin ta|charta|char ta)\b/);
  if (w) return BN_NUM_WORDS[w[1].replace(' ', '')] ?? null;
  return null;
}

// ── Labeled lines ("Name: …", "Adsress - …") ─────────────────────────────────

type Field = 'name' | 'phone' | 'address' | 'size' | 'product' | 'email' | 'city' | 'qty';
const KEY_PATTERNS: Array<[Field, RegExp]> = [
  ['name', /^(name|nam|naam|নাম|customer ?name|full ?name|receiver ?name|your ?name)$/],
  ['phone', /^(phone|ph|mobile|mob|number|num|no|contact|cell|ফোন|মোবাইল|নম্বর|নাম্বার)( ?(number|no|num|নম্বর|নাম্বার))?$/],
  ['address', /^(address|adress|adsress|addres|addrs|addr|add|location|thikana|ঠিকানা|delivery ?address|full ?address|home ?address)$/],
  ['size', /^(size|saiz|সাইজ)$/],
  ['product', /^(product|products|item|items|dress|পণ্য|product ?name|order)$/],
  ['email', /^(email|e-mail|mail|gmail|ইমেইল)$/],
  ['city', /^(city|district|zilla|zila|জেলা)$/],
  ['qty', /^(qty|quantity|pcs|piece)$/],
];

function labeled(line: string): { field: Field; value: string } | null {
  const m = line.match(/^\s*([A-Za-zঀ-৿ .-]{2,22}?)\s*([:：=]|[-–]+)\s*(.+)$/);
  if (!m) return null;
  const key = m[1].toLowerCase().replace(/[^a-zঀ-৿ ]/g, '').replace(/\s+/g, ' ').trim();
  const hit = KEY_PATTERNS.find(([, re]) => re.test(key));
  return hit ? { field: hit[0], value: m[3].trim() } : null;
}

// ── Free-text lines ──────────────────────────────────────────────────────────

const CHAT_WORDS = new Set([
  'ok', 'okay', 'done', 'hi', 'hello', 'hlw', 'hey', 'thanks', 'thank', 'you', 'yes', 'no', 'yeah', 'ji', 'jii', 'acha',
  'this', 'that', 'one', 'eta', 'ei', 'eita', 'oita', 'ta', 'tai', 'den', 'dien', 'diben', 'nibo', 'nebo', 'chai', 'lagbe',
  'ki', 'koto', 'ache', 'available', 'price', 'size', 'colour', 'color', 'delivery', 'charge', 'sending', 'send', 'wait',
  'please', 'pls', 'plz', 'vai', 'bhai', 'bhaia', 'bhaiya', 'apu', 'sir', 'nvm', 'confirm', 'order', 'kalke', 'aj', 'aaj',
  'possible', 'hobe', 'kore', 'korben', 'dekhi', 'try', 'good', 'nice', 'sure', 'want', 'need', 'how', 'what', 'when',
  'where', 'is', 'the', 'a', 'and', 'or', 'it', 'i', 'my', 'me', 'for', 'to', 'of', 'in', 'on', 'kobe', 'pabo', 'paben',
  'dam', 'taka', 'tk', 'advance', 'bkash', 'nagad', 'cash', 'shirt', 'pant', 'hoodie', 'jacket', 'black', 'white',
  'location', 'number', 'name', 'address', 'email', 'details', 'ase', 'nai', 'na', 'r', 'ar', 'o', 'jodi',
  'formal', 'casual', 'oversized', 'straight', 'cut', 'cotton', 'fit', 'regular', 'slim', 'sale', 'offer', 'stock',
  'bkash', 'bksh', 'nagad', 'rocket', 'trx', 'payment', 'paid', 'contact', 'phone', 'mobile',
  'denim', 'jeans', 'zipper', 'quarter', 'zip', 'gurkha', 'bootcut', 'sleeve', 'full', 'half', 'tshirt', 't-shirt', 'polo',
]);

function looksLikeName(line: string, notNames: Set<string> = new Set(), allowOneWord = false): boolean {
  const t = line.trim().replace(/[.,]+$/, '');
  if (!t || /[\d@?!]/.test(t) || ADDRESS_WORDS.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length < 1 || words.length > 4) return false;
  if (!words.every((w) => /^[A-Za-zঀ-৿.'-]{2,}$/.test(w))) return false;
  if (words.some((w) => CHAT_WORDS.has(w.toLowerCase()))) return false;
  if (words.length === 1 && notNames.has(t.toLowerCase())) return false;  // "Hazel" is a product here
  if (sizesIn(t).length) return false;
  // A one-word message is too often chat ("Formal", "Denim"); only trust it inside a details block
  return words.length >= 2 || (allowOneWord && /^[A-Zঀ-৿]/.test(t));
}

function looksLikeAddress(line: string, inBlock = false): boolean {
  const t = line.trim();
  if (t.length < 4 || /\?\s*$/.test(t)) return false;
  if (ADDRESS_WORDS.test(t)) return true;
  if (DISTRICTS.some((d) => wordIn(t, d)) || DHAKA_AREAS.some((a) => wordIn(t, a))) return true;
  if (Object.keys(BN_DISTRICTS).some((bn) => t.includes(bn))) return true;
  return inBlock && /\d/.test(t) && /[a-zঀ-৿]{3,}/i.test(t) && t.split(/\s+/).length >= 2 && !sizesIn(t).length;
}

// ── Products ─────────────────────────────────────────────────────────────────

const COLOR_STYLES = new Set(['black', 'white', 'cream', 'brown', 'ash', 'navy', 'grey', 'gray', 'blue', 'olive', 'beige']);
const TYPE_SYNONYMS: Record<string, string[]> = {
  hoodie: ['hoodie', 'hoody', 'hudi'],
  jacket: ['jacket', 'jaket'],
  zipper: ['zipper', 'zip'],
  denim: ['denim', 'jeans', 'jean'],
  pant: ['pant', 'pants', 'trouser', 'trousers'],
  shirt: ['shirt', 'sart'],
  quarter: ['quarter', 'qtr'],
  gurkha: ['gurkha', 'gurka', 'gorkha'],
  bootcut: ['bootcut', 'boot cut'],
  formal: ['formal'],
  full: ['full'],
  half: ['half'],
  sleeve: ['sleeve', 'hata'],
};

function splitName(name: string): { style: string; typeWords: string[] } {
  const [style, type = ''] = name.split('|').map((s) => s.trim());
  return { style: style.toLowerCase(), typeWords: type.toLowerCase().split(/[\s-]+/).filter(Boolean) };
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function mentionsStyle(words: string[], style: string): boolean {
  const parts = style.split(/\s+/);
  return words.some((_, i) => parts.every((p, k) => {
    const w = words[i + k];
    return w !== undefined && (w === p || (p.length >= 5 && editDistanceAtMostOne(w, p)));
  }));
}

function typeScore(text: string, typeWords: string[]): number {
  return typeWords.filter((t) => (TYPE_SYNONYMS[t] ?? [t]).some((syn) => wordIn(text, syn))).length;
}

export function productSlugFromLink(url: string): string | null {
  let u = url;
  try {
    const parsed = new URL(url);
    if (/(^|\.)facebook\.com$/.test(parsed.hostname) && parsed.searchParams.get('u')) u = parsed.searchParams.get('u')!;
  } catch { return null; }
  const m = u.match(/shingaraproduction\.com\/product\/([^/?#]+)/i);
  return m ? decodeURIComponent(m[1]).toLowerCase() : null;
}

type ProductHit = { product: CatalogProduct; score: number; lastIndex: number };

export function matchProducts(messages: ChatMessage[], catalog: CatalogProduct[], ignore: string[] = []): ProductHit[] {
  const hits = new Map<number, ProductHit>();
  const bump = (product: CatalogProduct, score: number, index: number) => {
    const h = hits.get(product.id);
    if (!h) hits.set(product.id, { product, score, lastIndex: index });
    else { h.score = Math.max(h.score, score); h.lastIndex = Math.max(h.lastIndex, index); }
  };
  messages.forEach((msg, index) => {
    for (const link of msg.links) {
      const slug = productSlugFromLink(link.url);
      const bySlug = slug && catalog.find((p) => p.slug === slug);
      if (bySlug) bump(bySlug, 100, index);
      else if (link.name) {
        // Post/link previews carry the product title, e.g. "Hazel | Denim Jacket – Shingara Production"
        const byTitle = catalog.find((p) => link.name!.toLowerCase().startsWith(p.name.toLowerCase()));
        if (byTitle) bump(byTitle, 90, index);
      }
    }
    let text = msg.text.toLowerCase();
    for (const s of ignore) if (s) text = text.split(s.toLowerCase()).join(' ');
    const words = text.replace(/[^a-z0-9ঀ-৿]+/g, ' ').trim().split(/\s+/);
    for (const p of catalog) {
      const { style, typeWords } = splitName(p.name);
      if (!style || !mentionsStyle(words, style)) continue;
      const ts = typeScore(text, typeWords);
      if (COLOR_STYLES.has(style) && ts === 0) continue;     // "the black one" is not "Black | Gurkha Pant"
      bump(p, 10 + ts, index);
    }
  });
  // Same style in two product types ("Hazel" jacket vs denim) → keep the best-typed ones
  const list = [...hits.values()];
  return list
    .filter((h) => !list.some((o) => o !== h && splitName(o.product.name).style === splitName(h.product.name).style && o.score > h.score))
    .sort((a, b) => b.score - a.score || b.lastIndex - a.lastIndex);
}

// ── Building one order ───────────────────────────────────────────────────────

const CANCEL_RE = /\b(cancel|lagbe na|nibo na|nebo na|order korbo na|thak|dorkar nai)\b|বাতিল/i;
const ADVANCE_RE = /advance/i;

function buildOrder(
  window: ChatMessage[],
  detailMsgs: ChatMessage[],
  catalog: CatalogProduct[],
): Omit<OrderCandidate, 'orderDate' | 'dateSource' | 'detailsAt'> {
  const notes: string[] = [];
  const fields: Partial<Record<Field, string>> = {};
  const customer = window.filter((m) => !m.fromPage);
  const set = (f: Field, v: string, overwrite = false) => {
    if (v && (overwrite || !fields[f])) fields[f] = v.trim();
  };

  // 1. "Name: …" style lines anywhere the customer wrote them (later ones win).
  //    Unlabeled lines straight after "Address:" continue the address.
  for (const m of customer) {
    let last: Field | null = null;
    for (const line of m.text.split('\n')) {
      const l = labeled(line);
      if (!l) {
        const t = line.trim();
        if (last === 'address' && t && !findPhones(t).length && !EMAIL_RE.test(t) && !sizesIn(t).length) fields.address = `${fields.address}, ${t}`;
        else last = null;
        continue;
      }
      last = l.field;
      if (l.field === 'phone') continue;                       // phone comes from the detail message
      set(l.field, l.value, true);
    }
  }

  // 2. Phone: the latest number the customer sent in this order
  // The first number, unless a later message corrects it ("wrong number", "bhul")
  const phones = [...new Set(detailMsgs.flatMap((m) => contactPhones(m.text)))];
  const corrected = detailMsgs.slice(1).some((m) => /\b(wrong|bhul|vul|sorry|correct|change|ager ta na)\b|ভুল/i.test(m.text));
  const phone = (corrected ? phones.at(-1) : phones[0]) ?? '';
  if (phones.length > 1) {
    notes.push(`Customer sent more than one number (${phones.join(', ')}). Using ${phone}${corrected ? ' — they said the earlier one was wrong' : ''}.`);
  }

  // 3. Unlabeled lines in and near the detail messages (±20 min), nearest first
  const anchors = detailMsgs.map((m) => new Date(m.at).getTime());
  const anchor = anchors[0];
  const gap = (m: ChatMessage) => Math.min(...anchors.map((a) => Math.abs(new Date(m.at).getTime() - a)));
  const nearby = customer.filter((m) => gap(m) <= 20 * 60_000).sort((a, b) => gap(a) - gap(b));
  const addressParts: string[] = [];
  const styles = new Set(catalog.flatMap((p) => { const n = splitName(p.name); return [n.style, ...n.typeWords]; }));
  for (const m of nearby) {
    const isBlock = m.text.includes('\n') && contactPhones(m.text).length > 0;
    for (const raw of m.text.split('\n')) {
      if (labeled(raw) || PAYMENT_LINE.test(raw)) continue;
      let line = raw.trim();
      const p = findPhones(line);
      if (p.length) {
        // "Rahim 017…" or "017… Mirpur 10" — the rest of the line can still be name/address
        line = toAsciiDigits(line).replace(PHONE_RE, ' | ').split('|').map((s) => s.trim()).filter(Boolean).join('\n');
        for (const part of line.split('\n')) {
          if (!fields.name && looksLikeName(part, styles, true)) set('name', part);
          else if (looksLikeAddress(part, true)) addressParts.push(part);
        }
        continue;
      }
      if (!line || EMAIL_RE.test(line)) continue;
      if (!fields.name && looksLikeName(line, styles, isBlock)) set('name', line);
      else if (!fields.address && looksLikeAddress(line, isBlock) && !addressParts.includes(line)) addressParts.push(line);
    }
  }
  if (!fields.address && addressParts.length) fields.address = addressParts.slice(0, 3).join(', ');

  // 4. Email
  for (const m of customer) {
    const e = m.text.match(EMAIL_RE);
    if (e) fields.email = e[0];
  }

  // 5. Size: last firm (non-question) mention by the customer; else the page's advice
  let size = fields.size ? sizesIn(`size ${fields.size}`)[0] ?? fields.size.toUpperCase() : '';
  const allSizes: string[] = [];
  if (!size) {
    let firm = '', asked = '';
    for (const m of customer) {
      const s = sizesIn(m.text);
      if (!s.length) continue;
      allSizes.push(...s.filter((x) => !allSizes.includes(x)));
      if (/\?\s*$/.test(m.text.trim())) asked = s.at(-1)!; else firm = s.at(-1)!;
    }
    size = firm || asked;
    if (!size) {
      const advice = window.filter((m) => m.fromPage).map((m) => m.text.match(PAGE_SIZE_ADVICE)).filter(Boolean).at(-1);
      const t = advice && (advice[1] || advice[2]);
      if (t) { size = SIZE_WORD[t.toLowerCase()] ?? ''; notes.push(`Size ${size} is what the page recommended — the customer didn't state one.`); }
    } else if (!firm && asked) {
      notes.push(`Customer asked about size ${asked} but didn't clearly confirm it.`);
    }
  }
  if (allSizes.length > 1) notes.push(`Customer mentioned sizes ${allSizes.join(', ')} — check which one they want.`);

  // 6. Products
  const qty = quantityIn(fields.qty ? `${fields.qty} pcs` : customer.map((m) => m.text).join('\n')) ?? 1;
  let hits = matchProducts(window, catalog, [fields.name ?? '']);
  if (fields.product) {
    const labeledHits = matchProducts([{ ...window[0], text: fields.product, links: [] }], catalog);
    if (labeledHits.length) hits = labeledHits;
  }
  const chosen = qty > 1 && hits.length > 1 ? hits.slice(0, Math.min(qty, 3)) : hits.slice(0, 1);
  if (hits.length > chosen.length) {
    notes.push(`Other products were also discussed: ${hits.slice(chosen.length, 5).map((h) => h.product.name).join(', ')}.`);
  }
  const items: DraftLine[] = chosen.map((h) => {
    const p = h.product;
    const v = size ? p.variations.find((x) => x.size.toUpperCase() === size) : undefined;
    if (size && !v) notes.push(`${p.name} has no size ${size}.`);
    else if (v && !v.inStock) notes.push(`${p.name} size ${size} is out of stock on the website.`);
    else if (!p.inStock) notes.push(`${p.name} is out of stock on the website.`);
    return {
      product: v ? `${p.name} - ${v.size}` : p.name,
      productId: p.id,
      variationId: v?.id,
      size: size || undefined,
      qty: chosen.length > 1 ? 1 : qty,
      price: v?.price || p.price,
    };
  });
  if (!items.length) {
    const photos = customer.some((m) => m.images.length);
    notes.push(photos
      ? 'Product was sent as a photo — pick it from the list.'
      : fields.product ? `Couldn't find "${fields.product}" on the website — pick the product.` : "Couldn't tell which product — pick it from the list.");
    items.push({ product: fields.product ?? '', size: size || undefined, qty, price: 0 });
  } else if (items.some((i) => !i.variationId) && size === '') {
    notes.push('No size found in the chat — pick one.');
  }

  // 7. Place → city and delivery charge
  const address = fields.address ?? '';
  const place = placeOf(`${address} ${fields.city ?? ''}`);
  if (place.note) notes.push(place.note);

  // 8. Things the reviewer should know
  const afterDetails = window.filter((m) => new Date(m.at).getTime() >= anchor);
  if (afterDetails.some((m) => m.fromPage && ADVANCE_RE.test(m.text))) {
    notes.push('The page asked for an advance — check the bKash payment before confirming.');
  }
  if (afterDetails.some((m) => !m.fromPage && CANCEL_RE.test(m.text))) {
    notes.push('The customer may have cancelled after sending details — read the chat.');
  }

  return {
    name: fields.name ?? '',
    phone,
    address,
    city: fields.city || place.city,
    email: fields.email ?? '',
    deliveryCharge: place.deliveryCharge,
    items,
    notes,
    excerpt: window.slice(-30),
  };
}

// ── Splitting a chat into orders ─────────────────────────────────────────────

const DAY = 24 * 3600_000;

/**
 * All orders in a chat, oldest first. `messages` must be oldest-first.
 * A new order starts when the customer sends a phone number more than a day
 * after the previous order's last one.
 */
export function findOrders(messages: ChatMessage[], catalog: CatalogProduct[], labels: ChatLabel[] = []): OrderCandidate[] {
  const time = (m: ChatMessage) => new Date(m.at).getTime();
  type Group = { details: ChatMessage[]; tag?: string; tagAt?: number };
  const groups: Group[] = [];
  for (const m of messages) {
    if (m.fromPage || !contactPhones(m.text).length) continue;
    const last = groups.at(-1);
    if (last && time(m) - time(last.details.at(-1)!) <= DAY) last.details.push(m);
    else groups.push({ details: [m] });
  }

  // Date tags: Business Suite labels ("Nov 28") and typed page messages ("#28nov").
  // A tag belongs to the latest order started before it (or up to a day after,
  // when the team labels first). Typed tags only reach 3 days back, so tagging a
  // repeat customer's new order never moves an old one; a label is put on the
  // chat as a whole, so it always means the latest order.
  const tags: Array<{ tag: string; at: number; label: boolean }> = [];
  for (const m of messages) {
    const tag = m.fromPage ? parseDateTag(m.text, m.at) : null;
    if (tag) tags.push({ tag, at: time(m), label: false });
  }
  for (const l of labels) {
    const tag = parseLabelDate(l.name, l.at);
    if (tag) tags.push({ tag, at: new Date(l.at).getTime(), label: true });
  }
  tags.sort((a, b) => a.at - b.at);

  const tagOnly: Array<{ tag: string; at: number }> = [];
  for (const t of tags) {
    const owner = [...groups].reverse().find((g) =>
      time(g.details[0]) <= t.at + DAY && (t.label || t.at - time(g.details.at(-1)!) <= 3 * DAY));
    if (owner && (!owner.tag || t.at >= owner.tagAt!)) { owner.tag = t.tag; owner.tagAt = t.at; }
    else if (!owner && !tagOnly.some((x) => x.tag === t.tag)) tagOnly.push({ tag: t.tag, at: t.at });
  }

  const out: OrderCandidate[] = [];
  groups.forEach((g, i) => {
    const start = time(g.details[0]);
    const prevEnd = i > 0 ? time(groups[i - 1].details.at(-1)!) : -Infinity;
    const nextStart = i + 1 < groups.length ? time(groups[i + 1].details[0]) : Infinity;
    const from = Math.max(prevEnd + 1, start - 4 * DAY);
    const to = Math.min(nextStart - 1, time(g.details.at(-1)!) + DAY);
    const window = messages.filter((m) => time(m) >= from && time(m) <= to);
    out.push({
      orderDate: g.tag ?? dhakaDay(g.details[0].at),
      dateSource: g.tag ? 'tag' : 'auto',
      detailsAt: g.details[0].at,
      ...buildOrder(window, g.details, catalog),
    });
  });

  for (const t of tagOnly) {
    const window = messages.filter((m) => time(m) >= t.at - 7 * DAY && time(m) <= t.at + DAY);
    const anchor: ChatMessage = { id: 'tag', at: new Date(t.at).toISOString(), fromPage: true, text: '', images: [], links: [] };
    const order = buildOrder(window.length ? window : [anchor], [anchor], catalog);
    order.notes.unshift("Tagged for this date, but the customer's phone number isn't in the chat text — add it.");
    out.push({ orderDate: t.tag, dateSource: 'tag', detailsAt: null, ...order });
  }
  return out;
}

/** A Business Suite label on a chat and when it was put there. */
export type ChatLabel = { name: string; at: string };

/** The date a label stands for: "Nov 28", "28 Nov", "nov28", "28NOV26", "28MARCH26". Other labels → null. */
export function parseLabelDate(name: string, at: string): string | null {
  const t = name.trim();
  const full = t.match(new RegExp(`^(\\d{1,2})\\s*${MONTH_RE}\\s*'?(\\d{2}|\\d{4})$`, 'i'));
  if (full) {
    const year = full[3].length === 2 ? 2000 + Number(full[3]) : Number(full[3]);
    const month = MONTHS.indexOf(full[2].slice(0, 3).toLowerCase()) + 1;
    const d = new Date(Date.UTC(year, month - 1, Number(full[1])));
    return d.getUTCMonth() === month - 1 ? d.toISOString().slice(0, 10) : null;
  }
  return /\d/.test(t) && t.length <= 16 ? parseDateText(t.replace(/^#/, ''), at) : null;
}
