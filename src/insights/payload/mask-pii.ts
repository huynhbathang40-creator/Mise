// PII masking for the insights payload (docs/05 "Privacy", privacy-engineering skill). EN + VI. Pure functions.
// A category label from a column that looks personal is replaced by `Item 1..n` before anything is sent. Names of columns are
// schema and may be sent (or aliased `Column A`); values are never sent unless they are group labels of at least 5 rows.
// Review gate: any change here needs security-privacy-expert sign-off (ADR 0005 deny list).
import type { INSIGHT_SEMANTIC_TYPES } from '../../contracts/insight.ts';

type Semantic = (typeof INSIGHT_SEMANTIC_TYPES)[number];

/** Lowercase, no diacritics (`đ` too), single spaces: "Họ tên" and "ho_ten" both become "ho ten". */
export function plain(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[đĐ]/g, (c) => (c === 'đ' ? 'd' : 'D'))
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Whole words (or whole phrases) after `plain()`. "customer" and "khach hang" are here on purpose: such a column nearly
// always holds people's names, and masking a label only costs a little readability.
const PERSONAL = [
  'name',
  'names',
  'fullname',
  'full name',
  'first name',
  'last name',
  'surname',
  'firstname',
  'lastname',
  'username',
  'user',
  'email',
  'emails',
  'e mail',
  'mail',
  'phone',
  'mobile',
  'cell',
  'tel',
  'telephone',
  'fax',
  'contact',
  'address',
  'addr',
  'street',
  'zip',
  'zipcode',
  'postcode',
  'postal',
  'ssn',
  'passport',
  'dob',
  'birthday',
  'birth',
  'tax id',
  'taxid',
  'national id',
  'cmnd',
  'cccd',
  'cmt',
  'mst',
  'customer',
  'client',
  'employee',
  'staff',
  'patient',
  'student',
  'member',
  'owner',
  'person',
  'buyer',
  'seller',
  'guest',
  'ho ten',
  'ho va ten',
  'ten',
  'hoten',
  'sdt',
  'dien thoai',
  'so dien thoai',
  'dia chi',
  'khach hang',
  'khach',
  'nhan vien',
  'benh nhan',
  'hoc sinh',
  'sinh vien',
  'thanh vien',
  'nguoi mua',
  'nguoi ban',
  'nguoi dung',
  'ngay sinh',
  'ma so thue',
  'so cmnd',
  'so cccd',
  'can cuoc',
];

const PERSONAL_SET = new Set(PERSONAL);

/** Does the column name look like it holds personal data? */
export function nameLooksPersonal(name: string): boolean {
  const p = plain(name);
  if (p === '') return false;
  if (PERSONAL_SET.has(p)) return true;
  const words = p.split(' ');
  if (words.some((w) => PERSONAL_SET.has(w))) return true;
  // Two-word phrases ("ho ten", "dien thoai") inside a longer name.
  for (let i = 0; i + 1 < words.length; i++)
    if (PERSONAL_SET.has(`${words[i]} ${words[i + 1]}`)) return true;
  for (let i = 0; i + 2 < words.length; i++)
    if (PERSONAL_SET.has(`${words[i]} ${words[i + 1]} ${words[i + 2]}`)) return true;
  return false;
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const PHONE = /(?:\+?\d[\s().-]?){9,}/;
const LONG_DIGITS = /\d{8,}/;

/** A value that looks like an email, a phone number or a long ID number, whatever its column is called. */
export function valueLooksPersonal(v: string): boolean {
  return EMAIL.test(v) || PHONE.test(v) || LONG_DIGITS.test(v.replace(/[\s.-]/g, ''));
}

/** Labels of these columns are masked: personal by name, identifiers, and free text with many distinct values. */
export function columnIsPersonal(name: string, semantic: Semantic | undefined): boolean {
  return nameLooksPersonal(name) || semantic === 'id' || semantic === 'high_card_text';
}

/** A column name that is itself a personal value (an email address used as a header): the whole payload must be aliased. */
export function headerLooksPersonal(name: string): boolean {
  return valueLooksPersonal(name);
}

/** Hands out `Item 1..n` in order of first use; the same value in the same column always gets the same item. */
export class ItemMasker {
  private readonly seen = new Map<string, number>();
  mask(column: string, value: string): string {
    const k = `${column.length}:${column}\u0000${value}`;
    let n = this.seen.get(k);
    if (n === undefined) {
      n = this.seen.size + 1;
      this.seen.set(k, n);
    }
    return `Item ${n}`;
  }
  get count(): number {
    return this.seen.size;
  }
}
