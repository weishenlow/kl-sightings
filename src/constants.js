// Lists used in forms. Edit these to add areas or item types.
const AREAS = [
  'Ampang', 'Bangsar', 'Brickfields', 'Bukit Bintang', 'Bukit Jalil', 'Cheras',
  'Chow Kit', 'Damansara', 'Desa ParkCity', 'Kepong', 'KLCC', 'Kuchai Lama',
  'Mont Kiara', 'Old Klang Road', 'Petaling Jaya', 'Puchong', 'Sentul',
  'Setapak', 'Seri Kembangan', 'Shah Alam', 'Subang Jaya', 'Sri Hartamas',
  'Sri Petaling', 'Taman Tun Dr Ismail (TTDI)', 'Titiwangsa', 'Wangsa Maju',
  'Other (KL / Selangor)',
];

const CATEGORIES = {
  car: 'Car',
  motorcycle: 'Motorcycle',
  bicycle: 'Bicycle',
  laptop: 'Laptop',
  phone: 'Phone',
  bag: 'Bag / wallet',
  package: 'Parcel / delivery',
  break_in: 'Break-in / vandalism',
  violence: 'Violence / kidnapping',
  other: 'Other',
};

// Categories where a person may be in danger right now: we push 999 hard.
const URGENT_CATEGORIES = new Set(['violence']);

const DAILY_POST_LIMIT = Number(process.env.DAILY_POST_LIMIT || 3);
const MAX_SEARCH_DAYS = 31;

// "WXY 1234", "wxy-1234", " Wxy1234 " -> "WXY1234"
function normalisePlate(input) {
  return String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// Malaysian mobile numbers: 01x-xxxxxxx(x) -> +601xxxxxxxx
function normalisePhone(input) {
  let p = String(input || '').replace(/[^0-9+]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0')) p = '6' + p;
  if (!/^601\d{8,9}$/.test(p)) return null;
  return '+' + p;
}

module.exports = {
  AREAS, CATEGORIES, URGENT_CATEGORIES, DAILY_POST_LIMIT, MAX_SEARCH_DAYS,
  normalisePlate, normalisePhone,
};
