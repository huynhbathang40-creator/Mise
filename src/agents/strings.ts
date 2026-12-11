// Agent Console copy for the GATE only (keys `agents.*`, docs/ux/03-screens.md §10), EN and VI. Owner:
// agent-console-engineer (draft); insight-writer edits the wording later. Console screens keep their copy in
// console/strings.ts so it ships only in the console chunk (docs/08 AC1.8: no console strings in the gate chunk).
// Kept out of src/locales/ so none of it ships in the public bundle; the language follows getLocale().
import { getLocale } from '../locales/index.ts';

export type Dict<K extends string> = Record<K, string>;

/** Builds a typed `t()` over an EN and a VI dictionary (same keys). */
export function makeT<K extends string>(en: Dict<K>, vi: Dict<K>) {
  return (key: K, params?: Record<string, string | number>): string => {
    const raw = (getLocale() === 'vi' ? vi : en)[key] ?? en[key];
    return params ? raw.replace(/\{(\w+)\}/g, (m, n: string) => (n in params ? String(params[n]) : m)) : raw;
  };
}

const en = {
  'agents.title': 'Agent Console',
  'agents.checking': 'Checking your access…',
  'agents.signin.title': 'Owner sign-in',
  'agents.signin.email': 'Email',
  'agents.signin.password': 'Password',
  'agents.signin.submit': 'Sign in',
  'agents.signin.google': 'Continue with Google',
  'agents.signin.failed': 'Sign-in failed ({reason}).',
  'agents.back': 'Back to Mise',
  'agents.signout': 'Sign out',
  'agents.denied.title': 'Not available for your account',
  'agents.denied.body': 'This area is for the owner of this site.',
  'agents.ended.title': 'Your session ended',
  'agents.ended.body': 'Sign in again to continue.',
  'agents.cantcheck.title': 'We couldn’t check your access',
  'agents.cantcheck.closed': 'The console is closed because it isn’t configured.',
  'agents.retry': 'Try again',
} as const;

export type GateKey = keyof typeof en;

const vi: Dict<GateKey> = {
  'agents.title': 'Bảng điều khiển agent',
  'agents.checking': 'Đang kiểm tra quyền truy cập…',
  'agents.signin.title': 'Đăng nhập chủ sở hữu',
  'agents.signin.email': 'Email',
  'agents.signin.password': 'Mật khẩu',
  'agents.signin.submit': 'Đăng nhập',
  'agents.signin.google': 'Tiếp tục với Google',
  'agents.signin.failed': 'Đăng nhập không thành công ({reason}).',
  'agents.back': 'Quay lại Mise',
  'agents.signout': 'Đăng xuất',
  'agents.denied.title': 'Không khả dụng với tài khoản của bạn',
  'agents.denied.body': 'Khu vực này dành cho chủ sở hữu trang.',
  'agents.ended.title': 'Phiên đăng nhập đã kết thúc',
  'agents.ended.body': 'Hãy đăng nhập lại để tiếp tục.',
  'agents.cantcheck.title': 'Chưa kiểm tra được quyền truy cập',
  'agents.cantcheck.closed': 'Bảng điều khiển đang đóng vì chưa được cấu hình.',
  'agents.retry': 'Thử lại',
};

export const at = makeT<GateKey>(en, vi);
