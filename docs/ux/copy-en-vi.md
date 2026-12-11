# Copy sheet EN / VI: date order, accounts, "What we send", /learn self-check, emails

Task IW1 (Wave 2), owner: `insight-writer` (Thu). Status: **draft for the owner's Vietnamese review (D4)**. The owner's
corrections become the source of truth; apply them to `src/locales/{en,vi}/*.json` when the front end exists.

Inputs: [01-date-order-confirmation.md](01-date-order-confirmation.md), [02-optional-accounts.md](02-optional-accounts.md),
interview 04 (R8, R9), decisions D13, D15, D17.

## How to read this sheet

- Keys are the stable keys from the UX specs. Keys marked **(new)** do not exist in the specs yet and are proposed here.
- Placeholders in braces (`{column}`, `{n}`) are kept exactly. The app fills them; **no number or date is written in copy**.
  Numbers and dates use `Intl` (`en-US`; `vi-VN` gives `dd/MM/yyyy` and `1.234,5`).
- **English plurals** use ICU `plural` (`#` is the number). **Vietnamese has no plural forms**, so VI uses the plain `{n}`.
- `{month}` is a month name only (EN `November`, VI `tháng 11`), as `Intl` gives it. VI adds the word `năm` before `{year}`.
- `{order}` is filled from `dateOrder.order.dmy` / `dateOrder.order.mdy`, so VI can use its own words.
- Register: VI addresses the reader as `bạn`, Mise speaks as `Mise`. Short sentences, active voice, no blame.
- Product words kept in English: Mise, Auto-Clean, Health Score, Power BI, Tableau, Power Query, Starter Kit, Agent Console, SHA-256.
- No pricing, plan or payment wording appears anywhere in this sheet.
- Anti-enumeration: sign-up, forgot-password and email texts never say whether an account exists. Checked per key below.

## Questions for the owner (Vietnamese review)

| # | Question | My choice | Alternative |
|---|---|---|---|
| V1 | VI name for the saved Cleaning Recipe | `công thức làm sạch` | keep `Recipe` in English |
| V2 | VI for "Day first / Month first" | `Ngày trước` / `Tháng trước` | `Ngày đứng trước` / `Tháng đứng trước` |
| V3 | VI for "SHA-256 fingerprint" | `Mã kiểm tra SHA-256` (plain) | `Dấu vân tay SHA-256`, or `Mã băm SHA-256` (technical) |
| V4 | VI for "Not now" | `Để sau` | `Không phải bây giờ` |
| V5 | VI for "Sign up" / "Create an account" | `Tạo tài khoản` | `Đăng ký` |
| V6 | Mise as the sentence subject (`Mise đã gửi...`) | yes | passive or no subject |
| V7 | `Item n` in the payload stays English in both languages (it is data, not copy), so VI copy quotes it as `"Item {n}"` | quote it | translate to `Mục {n}` (then payload and copy must change together) |

---

## 1. Date order step (`dateOrder.*`)

### 1.1 Issue card

| Key | EN | VI |
|---|---|---|
| `dateOrder.issue.title` | Some dates can be read two ways | Một số ngày có thể đọc theo hai cách |
| `dateOrder.issue.status` | Needs your answer | Cần bạn trả lời |
| `dateOrder.issue.body` | Dates like {example} could be {readingA} or {readingB}. Choose the order once and Mise remembers it. | Ngày như {example} có thể là {readingA} hoặc {readingB}. Bạn chọn thứ tự một lần, Mise sẽ nhớ. |
| `dateOrder.issue.cta` | Choose date order | Chọn thứ tự ngày |

### 1.2 Sheet

| Key | EN | VI |
|---|---|---|
| `dateOrder.sheet.title` | Which comes first in your dates? | Trong ngày của bạn, ngày hay tháng đứng trước? |
| `dateOrder.sheet.progress` | Question {i} of {n} | Câu hỏi {i} trên {n} |
| `dateOrder.sheet.column` | Column: {column} | Cột: {column} |
| `dateOrder.sheet.yourDates` | Your dates | Ngày trong tệp của bạn |
| `dateOrder.sheet.neighbours` | Other dates in this column: {list} | Các ngày khác trong cột này: {list} |
| `dateOrder.option.dmy.label` | Day first (day/month/year) | Ngày trước (ngày/tháng/năm) |
| `dateOrder.option.mdy.label` | Month first (month/day/year) | Tháng trước (tháng/ngày/năm) |
| `dateOrder.option.none.label` | Don't convert this column | Không chuyển đổi cột này |
| `dateOrder.option.reading` | {example} reads as {date} | {example} được hiểu là {date} |
| `dateOrder.option.span` | All your dates would run from {start} to {end} | Toàn bộ ngày của bạn sẽ nằm trong khoảng từ {start} đến {end} |
| `dateOrder.option.none.help` | The column stays as text. There will be no time axis from it. | Cột được giữ nguyên dạng văn bản. Sẽ không có trục thời gian từ cột này. |
| `dateOrder.option.misfit` | {n, plural, one {# row won't fit and will be left empty} other {# rows won't fit and will be left empty}} | {n} dòng không khớp và sẽ để trống |
| `dateOrder.mixed.note` | This column mixes both orders. Mise can't tell which rows are which. | Cột này trộn cả hai thứ tự. Mise không phân biệt được dòng nào theo thứ tự nào. |
| `dateOrder.sameForOthers` | Use the same order for {n, plural, one {# other date column} other {# other date columns}} | Dùng cùng thứ tự cho {n} cột ngày khác |
| `dateOrder.hint.choose` **(new)** | Choose an option to continue | Hãy chọn một cách để tiếp tục |
| `dateOrder.loading` | Reading your dates... | Đang đọc các ngày của bạn... |
| `dateOrder.error.examples` | We couldn't read the dates to show examples. You can pick an order anyway, or leave this column as text. | Mise không đọc được các ngày để hiển thị ví dụ. Bạn vẫn có thể chọn thứ tự, hoặc để cột này ở dạng văn bản. |
| `dateOrder.error.retry` | Try again | Thử lại |
| `dateOrder.a11y.options` | Date order for {column} | Thứ tự ngày cho cột {column} |

### 1.3 Suggestion tags

| Key | EN | VI |
|---|---|---|
| `dateOrder.suggest.neighbours` | Suggested: other dates here are in {month} {year} | Gợi ý: các ngày khác ở đây thuộc {month} năm {year} |
| `dateOrder.suggest.span` | Suggested: this keeps the dates close together | Gợi ý: cách đọc này giữ các ngày gần nhau |
| `dateOrder.suggest.locale` | Suggested: the usual order for your language | Gợi ý: thứ tự thường dùng cho ngôn ngữ của bạn |

### 1.4 Buttons

| Key | EN | VI |
|---|---|---|
| `dateOrder.cta.continue` | Continue | Tiếp tục |
| `dateOrder.cta.done` | Done | Xong |
| `dateOrder.cta.learn` | Why am I asked? | Vì sao Mise hỏi? |
| `dateOrder.cta.close` | Close and go back to your score | Đóng và quay lại điểm của bạn |

### 1.5 Order words (separate keys so VI can inflect)

| Key | EN | VI |
|---|---|---|
| `dateOrder.order.dmy` | day/month | ngày/tháng |
| `dateOrder.order.mdy` | month/day | tháng/ngày |

### 1.6 Preview, recipe, replay, conflict

| Key | EN | VI |
|---|---|---|
| `dateOrder.preview.line` | Read as {order} | Đọc theo thứ tự {order} |
| `dateOrder.preview.evidence` | Read as {order}, because {example} can only be that order | Đọc theo thứ tự {order}, vì {example} chỉ có thể là thứ tự này |
| `dateOrder.preview.change` | Change date order | Đổi thứ tự ngày |
| `dateOrder.preview.misfit` | {n, plural, one {# date didn't fit and is empty} other {# dates didn't fit and are empty}} | {n} ngày không khớp nên để trống |
| `dateOrder.preview.misfitShow` | Show them | Xem các ngày đó |
| `dateOrder.done.status` | Cleaned. Dates in {column} were read as {order}. | Đã làm sạch. Các ngày trong cột {column} được đọc theo thứ tự {order}. |
| `dateOrder.recipe.step` | Read dates in {column} as {order} | Đọc ngày trong cột {column} theo thứ tự {order} |
| `dateOrder.recipe.chosen` | You chose this on {date} | Bạn chọn thứ tự này vào ngày {date} |
| `dateOrder.recipe.none` | Dates in {column} are kept as text | Các ngày trong cột {column} được giữ ở dạng văn bản |
| `dateOrder.replay.line` | Dates in {column} are read as {order}. You chose this on {date}. | Các ngày trong cột {column} được đọc theo thứ tự {order}. Bạn đã chọn vào ngày {date}. |
| `dateOrder.conflict.title` | This file disagrees with your saved date order | Tệp này không khớp với thứ tự ngày bạn đã lưu |
| `dateOrder.conflict.body` | {example} can't be read as {order}. This affects {n, plural, one {# date} other {# dates}} in {column}. | {example} không thể đọc theo thứ tự {order}. Điều này ảnh hưởng đến {n} ngày trong cột {column}. |
| `dateOrder.conflict.keep` | Keep my saved order ({n, plural, one {# date} other {# dates}} will be empty) | Giữ thứ tự đã lưu ({n} ngày sẽ để trống) |
| `dateOrder.conflict.once` | Use the other order this time only | Dùng thứ tự còn lại chỉ lần này |
| `dateOrder.conflict.update` | Change the saved order in my recipe | Đổi thứ tự đã lưu trong công thức làm sạch của tôi |

### 1.7 Learn mode card: why ambiguous dates matter

Keys `dateOrder.learn.what`, `.why`, `.does`, `.when`. Four short parts, one idea. Placeholders: `{example}`, `{readingA}`,
`{readingB}` (filled from the user's own column, shown locally only). EN is 75 words, VI is within the same limit by
sentence count. "See the SQL" and the Power Query step are added by the card component from the recorded `day_order`
(code, never written here).

| Key | EN | VI |
|---|---|---|
| `dateOrder.learn.what` | A date like {example} can mean {readingA} or {readingB}. The file does not say which. | Ngày như {example} có thể là {readingA} hoặc {readingB}. Tệp không cho biết là ngày nào. |
| `dateOrder.learn.why` | A wrong guess puts sales in the wrong month. Trends and year-to-date totals in Power BI or Tableau then look fine but are wrong, and no error appears. | Đọc sai thì doanh số rơi vào nhầm tháng. Xu hướng và số lũy kế từ đầu năm trong Power BI hoặc Tableau vẫn trông bình thường nhưng sai, và không có lỗi nào báo ra. |
| `dateOrder.learn.does` | Mise asks you once, saves your answer in the recipe and reuses it. It never guesses on its own. | Mise hỏi bạn một lần, lưu câu trả lời vào công thức làm sạch rồi dùng lại. Mise không tự đoán. |
| `dateOrder.learn.when` | If the column is not really a date, choose "Don't convert this column". | Nếu cột không thật sự là ngày, hãy chọn "Không chuyển đổi cột này". |

---

## 2. Accounts (`account.*`, `agents.gate.*`)

Anti-enumeration check: `account.check.signup` is shown for new and existing emails, `account.check.reset` is hedged
("If ... has an account"), `account.login.wrong` never says which part is wrong, and nothing says "email taken" or
"no account found".

### 2.1 Entry and intro

| Key | EN | VI |
|---|---|---|
| `account.entry.row` | Account (optional) | Tài khoản (không bắt buộc) |
| `account.entry.signedOut` | Not signed in | Chưa đăng nhập |
| `account.entry.settingsButton` | Settings | Cài đặt |
| `account.intro.title` | Account (optional) | Tài khoản (không bắt buộc) |
| `account.intro.honest` | Everything in Mise works without an account. An account only saves your email for now. | Mọi tính năng của Mise đều dùng được mà không cần tài khoản. Hiện tại, tài khoản chỉ lưu email của bạn. |
| `account.intro.privacy` | Your files stay on this device, with or without an account. An account stores your email address, nothing else. | Tệp của bạn luôn ở trên thiết bị này, dù có tài khoản hay không. Tài khoản chỉ lưu địa chỉ email của bạn, không lưu gì khác. |
| `account.cta.google` | Continue with Google | Tiếp tục với Google |
| `account.cta.login` | Log in with email | Đăng nhập bằng email |
| `account.cta.signup` | Create an account | Tạo tài khoản |
| `account.cta.notNow` | Not now | Để sau |
| `account.cta.back` | Back | Quay lại |

### 2.2 Log in

| Key | EN | VI |
|---|---|---|
| `account.login.title` | Log in | Đăng nhập |
| `account.login.email` | Email | Email |
| `account.login.password` | Password | Mật khẩu |
| `account.login.submit` | Log in | Đăng nhập |
| `account.login.loading` | Logging in... | Đang đăng nhập... |
| `account.login.slow` | This is taking longer than usual. You can wait or try again. | Việc này đang lâu hơn bình thường. Bạn có thể đợi thêm hoặc thử lại. |
| `account.login.forgot` | Forgot password? | Quên mật khẩu? |
| `account.login.wrong` | That email and password don't match. Check them and try again, or reset your password. | Email và mật khẩu không khớp. Hãy kiểm tra lại rồi thử lại, hoặc đặt lại mật khẩu. |
| `account.login.rateLimit` | Too many tries. Wait a few minutes, then try again. | Bạn đã thử quá nhiều lần. Hãy đợi vài phút rồi thử lại. |

### 2.3 Sign up

| Key | EN | VI |
|---|---|---|
| `account.signup.title` | Create an account | Tạo tài khoản |
| `account.signup.passwordHelp` | At least {min} characters. Paste from your password manager if you like. | Tối thiểu {min} ký tự. Bạn có thể dán mật khẩu từ trình quản lý mật khẩu. |
| `account.signup.submit` | Create account | Tạo tài khoản |
| `account.signup.loading` | Creating your account... | Đang tạo tài khoản... |
| `account.signup.haveAccount` | I already have an account | Tôi đã có tài khoản |
| `account.signup.privacyNote` | By creating an account you agree to the privacy note. | Khi tạo tài khoản, bạn đồng ý với thông báo quyền riêng tư. |

`account.signup.privacyNote` is **pending the owner (O3)**: show it only if a privacy note page exists.

### 2.4 Errors, password toggle

| Key | EN | VI |
|---|---|---|
| `account.error.emailInvalid` | That doesn't look like an email address. Check it, for example name@example.com. | Đây có vẻ không phải địa chỉ email. Hãy kiểm tra lại, ví dụ ten@example.com. |
| `account.error.passwordShort` | Use at least {min} characters. | Hãy dùng tối thiểu {min} ký tự. |
| `account.error.passwordWeak` | That password is easy to guess. Try a longer one. | Mật khẩu này dễ bị đoán. Hãy thử mật khẩu dài hơn. |
| `account.error.offline` | You're offline, or Mise can't reach the sign-in service. Mise still works without an account. Check your connection and try again. | Bạn đang ngoại tuyến, hoặc Mise không kết nối được với dịch vụ đăng nhập. Mise vẫn dùng được mà không cần tài khoản. Hãy kiểm tra kết nối rồi thử lại. |
| `account.error.generic` | Something went wrong. Try again in a moment. | Đã có lỗi xảy ra. Hãy thử lại sau ít phút. |
| `account.error.retry` | Try again | Thử lại |
| `account.password.show` | Show password | Hiện mật khẩu |
| `account.password.hide` | Hide password | Ẩn mật khẩu |

### 2.5 Check your email, unconfirmed, confirmation link

| Key | EN | VI |
|---|---|---|
| `account.check.title` | Check your email | Kiểm tra email của bạn |
| `account.check.signup` **(revised)** | If {email} is right, an email is on its way. Open the link in it on any device, or enter the code here. | Nếu {email} đúng, một email đang được gửi đến. Hãy mở liên kết trong email trên bất kỳ thiết bị nào, hoặc nhập mã ngay tại đây. |
| `account.check.reset` **(revised)** | If {email} has an account, an email is on its way with a link and a code to choose a new password. | Nếu {email} có tài khoản, một email đang được gửi đến với liên kết và mã để chọn mật khẩu mới. |
| `account.check.help` | Nothing arrived? Look in spam or junk, and check the address above. | Chưa thấy email? Hãy xem trong thư rác (spam) và kiểm tra lại địa chỉ ở trên. |
| `account.check.resend` | Resend email | Gửi lại email |
| `account.check.resendWait` | Available in {seconds, plural, one {# second} other {# seconds}} | Có thể gửi lại sau {seconds} giây |
| `account.check.otherDevice` **(revised)** | The link works on any device. If it opens on a different device, you'll be asked to tap to confirm there. Or enter the code in this app. | Liên kết dùng được trên bất kỳ thiết bị nào. Nếu bạn mở trên thiết bị khác, bạn sẽ được yêu cầu bấm xác nhận ở đó. Hoặc nhập mã trong ứng dụng này. |
| `account.check.enterCode` **(new)** | Enter the code | Nhập mã |
| `account.check.changeEmail` | Use a different email | Dùng email khác |
| `account.unconfirmed.title` | Your email isn't confirmed yet | Email của bạn chưa được xác nhận |
| `account.unconfirmed.body` | {email} isn't confirmed yet. Open the link we sent, or ask for a new one. | {email} chưa được xác nhận. Hãy mở liên kết Mise đã gửi, hoặc yêu cầu liên kết mới. |
| `account.unconfirmed.resend` | Resend confirmation email | Gửi lại email xác nhận |
| `account.confirm.title` **(new)** | Confirm your email | Xác nhận email của bạn |
| `account.confirm.prompt` **(new)** | Tap the button to finish. Nothing is confirmed until you do. | Hãy bấm nút để hoàn tất. Chưa có gì được xác nhận cho đến khi bạn bấm. |
| `account.confirm.button` **(new)** | Confirm my email | Xác nhận email của tôi |
| `account.confirm.loading` | Confirming your email... | Đang xác nhận email của bạn... |
| `account.confirm.success` | Your email is confirmed. You're signed in. | Email của bạn đã được xác nhận. Bạn đã đăng nhập. |
| `account.confirm.expired` | This link has expired or was already used. | Liên kết này đã hết hạn hoặc đã được dùng. |
| `account.confirm.error` | We couldn't confirm your email. Try the link again, or ask for a new one. | Mise không xác nhận được email của bạn. Hãy thử mở lại liên kết, hoặc yêu cầu liên kết mới. |
| `account.confirm.continue` | Continue to Mise | Tiếp tục vào Mise |

### 2.5b "Enter the code" screen (new)

Opens from "Enter the code" on the check-your-email screen, for sign-up (`type: email`) and reset (`type: recovery`). The
code length is a project setting, so no copy writes a digit count; the app passes `{length}` only if it is known.
Error texts are the same for a wrong, expired or used code and for an unknown email, so they never say which part failed
or whether an account exists.

| Key | EN | VI |
|---|---|---|
| `account.code.title` | Enter the code | Nhập mã |
| `account.code.body` | Type the code from the email we sent to {email}. | Nhập mã trong email Mise đã gửi đến {email}. |
| `account.code.label` | Code | Mã |
| `account.code.help` | The code is in the same email as the link. It works once and expires after a short time. | Mã nằm trong cùng email với liên kết. Mã chỉ dùng được một lần và hết hạn sau một thời gian ngắn. |
| `account.code.submit` | Confirm code | Xác nhận mã |
| `account.code.verifying` | Checking the code... | Đang kiểm tra mã... |
| `account.code.success.signup` | Your email is confirmed. You're signed in. | Email của bạn đã được xác nhận. Bạn đã đăng nhập. |
| `account.code.success.reset` | Code accepted. Choose a new password. | Mã hợp lệ. Hãy chọn mật khẩu mới. |
| `account.code.invalid` | That code didn't work. Check it, or ask for a new one. | Mã này không dùng được. Hãy kiểm tra lại, hoặc yêu cầu mã mới. |
| `account.code.rateLimit` | Too many tries. Wait a few minutes, then try again. | Bạn đã thử quá nhiều lần. Hãy đợi vài phút rồi thử lại. |
| `account.code.resend` | Send a new code | Gửi mã mới |
| `account.code.back` | Back to "Check your email" | Quay lại "Kiểm tra email của bạn" |
| `account.code.a11y` | Code from your email | Mã từ email của bạn |

### 2.6 Forgot and reset password

| Key | EN | VI |
|---|---|---|
| `account.forgot.title` | Forgot your password? | Quên mật khẩu? |
| `account.forgot.body` | Enter your email. If it has an account, we'll send a link to choose a new password. | Nhập email của bạn. Nếu email có tài khoản, Mise sẽ gửi một liên kết để chọn mật khẩu mới. |
| `account.forgot.submit` | Send reset link | Gửi liên kết đặt lại |
| `account.forgot.rateLimit` | We just sent one. Wait a minute before asking again. | Mise vừa gửi một liên kết. Hãy đợi một phút rồi yêu cầu lại. |
| `account.reset.checking` **(revised, shown only while the page reads the link, not while it verifies)** | Opening your link... | Đang mở liên kết của bạn... |
| `account.reset.tapNote` **(new)** | Your link is checked when you tap "Save password". | Liên kết của bạn được kiểm tra khi bạn bấm "Lưu mật khẩu". |
| `account.reset.title` | Choose a new password | Chọn mật khẩu mới |
| `account.reset.newPassword` | New password | Mật khẩu mới |
| `account.reset.submit` | Save password | Lưu mật khẩu |
| `account.reset.saving` | Saving... | Đang lưu... |
| `account.reset.success` | Password changed. You're signed in. | Đã đổi mật khẩu. Bạn đã đăng nhập. |
| `account.reset.expiredTitle` | This reset link no longer works | Liên kết đặt lại này không còn dùng được |
| `account.reset.expiredBody` | Links expire after a short time and work once. Ask for a new one. | Liên kết chỉ có hiệu lực trong thời gian ngắn và chỉ dùng được một lần. Hãy yêu cầu liên kết mới. |
| `account.reset.sendNew` | Send a new link | Gửi liên kết mới |
| `account.reset.error` | We couldn't save the new password. Try again, or ask for a new link. | Mise không lưu được mật khẩu mới. Hãy thử lại, hoặc yêu cầu liên kết mới. |

Deviation from the seed: `account.forgot.body` says "If it has an account" so that the form itself never promises an
email will arrive for any address. Wren to confirm.

### 2.7 Google

| Key | EN | VI |
|---|---|---|
| `account.google.opening` | Opening Google... | Đang mở Google... |
| `account.google.success` | Signed in as {email} | Đã đăng nhập với {email} |
| `account.google.cancelled` | Google sign-in was cancelled. Nothing changed. | Bạn đã hủy đăng nhập bằng Google. Không có gì thay đổi. |
| `account.google.failed` | Google sign-in didn't work. Try again, or use your email instead. | Đăng nhập bằng Google không thành công. Hãy thử lại, hoặc dùng email của bạn. |
| `account.google.code` | Code: {code} | Mã: {code} |
| `account.google.again` | Try Google again | Thử lại với Google |
| `account.google.exists` | An account with this email already exists. Log in with your email and password. | Email này đã có tài khoản. Hãy đăng nhập bằng email và mật khẩu. |
| `account.google.openApp` | Signed in. You can return to the Mise app. | Đã đăng nhập. Bạn có thể quay lại ứng dụng Mise. |

`account.google.exists` reveals that the email has an account. This is the one place the spec allows it (a Google
sign-in is already proven by the person's own Google login, not an anonymous probe). Vera to confirm it is acceptable.

### 2.8 Signed-in status and account sheet

| Key | EN | VI |
|---|---|---|
| `account.status.signedIn` | Signed in as {email} | Đã đăng nhập với {email} |
| `account.status.signedOut` | Signed out. Your files and recipes on this device were not changed. | Đã đăng xuất. Tệp và công thức làm sạch trên thiết bị này không bị thay đổi. |
| `account.status.dismiss` | Dismiss | Đóng |
| `account.me.method.email` | Signed in with email | Đăng nhập bằng email |
| `account.me.method.google` | Signed in with Google | Đăng nhập bằng Google |
| `account.me.stores` | Your account stores your email only. Your files and recipes stay on this device. | Tài khoản của bạn chỉ lưu email. Tệp và công thức làm sạch của bạn ở lại trên thiết bị này. |
| `account.me.signOut` | Sign out | Đăng xuất |
| `account.me.signOutKeeps` | Signing out keeps your files and recipes on this device. | Đăng xuất không xóa tệp và công thức làm sạch trên thiết bị này. |
| `account.me.agentConsole` | Agent Console | Agent Console |
| `account.me.delete` | Delete my account | Xóa tài khoản của tôi |
| `account.signOut.unsentDraft` | You have an unsent message. Sign out anyway? | Bạn có một tin nhắn chưa gửi. Vẫn đăng xuất? |
| `account.offline.banner` | You're offline. Sign in needs a connection. Mise still works without an account. | Bạn đang ngoại tuyến. Đăng nhập cần có kết nối mạng. Mise vẫn dùng được mà không cần tài khoản. |

### 2.9 `/agents` gate

| Key | EN | VI |
|---|---|---|
| `agents.gate.checking` | Checking your access... | Đang kiểm tra quyền truy cập của bạn... |
| `agents.gate.signedOutTitle` | Owner sign-in | Đăng nhập dành cho chủ sở hữu |
| `agents.gate.signedOutBody` | This area is for the Mise owner. The rest of Mise works without an account. | Khu vực này dành cho chủ sở hữu Mise. Phần còn lại của Mise dùng được mà không cần tài khoản. |
| `agents.gate.deniedTitle` | This area isn't available for your account | Khu vực này không dành cho tài khoản của bạn |
| `agents.gate.deniedBody` | The Agent Console is for the Mise owner. Your account works fine and everything else in Mise is open to you. | Agent Console dành cho chủ sở hữu Mise. Tài khoản của bạn vẫn hoạt động bình thường và bạn có thể dùng mọi phần khác của Mise. |
| `agents.gate.back` | Back to Mise | Quay lại Mise |
| `agents.gate.checkFailed` | We couldn't check your access. Check your connection and try again. | Mise không kiểm tra được quyền truy cập của bạn. Hãy kiểm tra kết nối rồi thử lại. |
| `agents.gate.sessionEnded` | Your session ended. Log in again to continue. | Phiên đăng nhập đã kết thúc. Hãy đăng nhập lại để tiếp tục. |

---

## 3. "What we send" panel additions

The panel shows the exact bytes posted to `/api/insights` (R8). New keys sit under `whatWeSend.*`. `{size}` and `{limit}`
are formatted by the app (for example kilobytes) with `Intl`; `{hash}` is the lowercase hexadecimal SHA-256 of the exact
posted body, computed in the browser on the same bytes that are shown and sent.

| Key | EN | VI |
|---|---|---|
| `whatWeSend.exact` **(new)** | This is the exact text sent to the AI service, character for character. | Đây là chính xác nội dung được gửi đến dịch vụ AI, từng ký tự một. |
| `whatWeSend.size` **(new)** | Size: {size} (the limit is {limit}) | Dung lượng: {size} (mức tối đa là {limit}) |
| `whatWeSend.fingerprint.label` **(new)** | SHA-256 fingerprint | Mã kiểm tra SHA-256 |
| `whatWeSend.fingerprint.help` **(new)** | A fingerprint is a short code worked out from the exact text above. Change one character and the code changes. You can work it out yourself and compare. | Mã kiểm tra là một dãy ký tự ngắn được tính từ chính xác đoạn văn bản ở trên. Chỉ cần đổi một ký tự, mã sẽ khác. Bạn có thể tự tính và so sánh. |
| `whatWeSend.fingerprint.copy` **(new)** | Copy fingerprint | Sao chép mã kiểm tra |
| `whatWeSend.copyBody` **(new)** | Copy what we send | Sao chép nội dung được gửi |
| `whatWeSend.copied` **(new)** | Copied | Đã sao chép |
| `whatWeSend.removed` **(new)** | Names that look personal are replaced by "Item {n}". Groups with fewer than {minRows} rows are left out. | Tên có vẻ là thông tin cá nhân được thay bằng "Item {n}". Các nhóm có ít hơn {minRows} dòng bị loại bỏ. |
| `whatWeSend.aiOff` **(new)** | AI is off. Mise sends nothing. | AI đang tắt. Mise không gửi gì cả. |
| `whatWeSend.verifyLink` **(new)** | Check it yourself | Tự kiểm tra |
| `whatWeSend.account` | Account: your email address and password go to the sign-in service only when you sign up or log in. Your files, rows and column names are never sent to it. | Tài khoản: địa chỉ email và mật khẩu của bạn chỉ được gửi đến dịch vụ đăng nhập khi bạn tạo tài khoản hoặc đăng nhập. Tệp, các dòng dữ liệu và tên cột của bạn không bao giờ được gửi đến đó. |
| `whatWeSend.accountGoogle` **(new, pending Vera and the owner)** | With Google: Google sees that you are signing in to Mise. Mise never sends Google your files or data. | Với Google: Google biết bạn đang đăng nhập vào Mise. Mise không bao giờ gửi tệp hay dữ liệu của bạn cho Google. |

---

## 4. /learn: "Check it yourself" (R9)

Placeholders: `{site}` is the site's host name (code fills it), `{repoUrl}` is the repository address.
Step 5 is shown **only if the repository is public** (interview 04, owner question 2, not yet answered; see the handoff).
Commands and file names are literal text and are not translated.

| Key | EN | VI |
|---|---|---|
| `learn.check.title` | Check it yourself | Tự kiểm tra |
| `learn.check.intro` | Mise says your files never leave your device. You don't have to take our word for it. These checks need no special skills. | Mise cam kết tệp của bạn không rời khỏi thiết bị. Bạn không cần tin lời chúng tôi, hãy tự kiểm tra. Các bước dưới đây không đòi hỏi kỹ năng đặc biệt. |
| `learn.check.device` | Use a computer for the browser steps. Phone browsers usually don't show the Network tab. | Hãy dùng máy tính cho các bước trong trình duyệt. Trình duyệt trên điện thoại thường không hiển thị thẻ Network. |
| `learn.check.step1.title` | See what leaves your browser | Xem những gì rời khỏi trình duyệt |
| `learn.check.step1.body` | Open Mise. Open your browser's developer tools (usually F12, or Cmd+Option+I on a Mac) and choose the Network tab. Now load a file. You should see requests to this site only. With AI on, you will see one request to /api/insights. Open it, read its body and compare it with the text in the "What we send" panel. They should match. If you sign in, you will also see requests to the sign-in service. They carry only your email and password. | Mở Mise. Mở công cụ dành cho nhà phát triển của trình duyệt (thường là F12, hoặc Cmd+Option+I trên máy Mac) và chọn thẻ Network. Sau đó nạp một tệp. Bạn chỉ nên thấy các yêu cầu gửi đến chính trang này. Khi AI đang bật, bạn sẽ thấy một yêu cầu đến /api/insights. Mở yêu cầu đó, đọc nội dung gửi đi và so với đoạn văn bản trong bảng "What we send". Hai bên phải giống nhau. Nếu bạn đăng nhập, bạn cũng sẽ thấy yêu cầu đến dịch vụ đăng nhập. Chúng chỉ chứa email và mật khẩu của bạn. |
| `learn.check.step2.title` | Turn AI off | Tắt AI |
| `learn.check.step2.body` | Switch AI off in Settings and repeat the first check. There should be no request to /api at all. Mise then writes insights from built-in sentences. | Tắt AI trong Cài đặt rồi lặp lại bước đầu tiên. Sẽ không có yêu cầu nào đến /api. Khi đó Mise viết nhận định từ các câu mẫu có sẵn. |
| `learn.check.step3.title` | Go offline | Thử khi không có mạng |
| `learn.check.step3.body` | Install Mise, then turn off your network (airplane mode works). Clean one of your own files, look at its Health Score and download the Starter Kit. It all still works, because nothing needs a server. | Cài Mise, rồi tắt mạng (bật chế độ máy bay là được). Làm sạch một tệp của chính bạn, xem Health Score và tải Starter Kit. Mọi thứ vẫn chạy, vì không có gì cần đến máy chủ. |
| `learn.check.step4.title` | Read the security rules | Đọc các quy tắc bảo mật |
| `learn.check.step4.body` | Open a terminal and run the command below. In the answer, find the line that starts with content-security-policy. It lists the only addresses your browser lets Mise talk to. Look for connect-src. The line should appear once. | Mở cửa sổ dòng lệnh (terminal) và chạy lệnh bên dưới. Trong kết quả, tìm dòng bắt đầu bằng content-security-policy. Dòng này liệt kê các địa chỉ duy nhất mà trình duyệt cho phép Mise kết nối. Hãy xem mục connect-src. Dòng này chỉ nên xuất hiện một lần. |
| `learn.check.step4.command` | curl -I https://{site}/ | curl -I https://{site}/ |
| `learn.check.step5.title` | Read the code | Đọc mã nguồn |
| `learn.check.step5.body` | The code is public at {repoUrl}. Every network call lives in the folder src/app/api/. Read it, and read the schema that rejects anything extra. | Mã nguồn được công khai tại {repoUrl}. Mọi lệnh gọi mạng đều nằm trong thư mục src/app/api/. Hãy đọc thư mục đó, và đọc lược đồ (schema) từ chối mọi dữ liệu thừa. |
| `learn.check.help` | If these steps feel hard, ask someone who works with websites. They take only a few minutes. | Nếu các bước này khó, hãy nhờ một người làm về web. Chỉ mất vài phút. |
| `learn.check.after` | These checks show what this version does. Run them again after an update. | Các bước này cho thấy phiên bản hiện tại hoạt động thế nào. Hãy kiểm tra lại sau mỗi lần cập nhật. |

---

## 5. Supabase email templates (draft, revised for token_hash links and codes)

For SA1 (`supabase-auth-engineer`) to install. Source: docs/11-supabase-auth.md §2.4, §5.2, §5.3. Decisions this sheet follows:

- **One bilingual template per email type** (Confirm signup, Reset password). Supabase has one template per type, and the
  language is never stored in `user_metadata`. Each template holds the combined subject, an EN block, a divider, then a VI
  block. **Block order (EN first or VI first) is the owner's choice (Q5); EN first is drafted here.**
- **The link goes to the site, not to Supabase:** `{{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email` and
  `{{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery`. The page verifies only after the person taps, so
  a mail scanner that opens the link does not use it up. It works on any device.
- **The same email shows the code** `{{ .Token }}` for the "Enter the code" screen. The copy never says how many digits,
  because the code length is a project setting.
- Variables are written exactly as Supabase expects (`{{ .SiteURL }}`, `{{ .TokenHash }}`, `{{ .Token }}`); the names are
  unverified in docs/11, so SA1 checks the email-templates page before installing. The `&` in the link stays as `&`.
- Other types (magic link, change email, invite, reauthentication) are never triggered in v1; SA1 sets a short bilingual
  text so a stray trigger never sends the default English text. Drafted in 5.3.

**Pending the owner (UX question O3):** the privacy-note link and the contact address are not decided. Each template holds
one marked line per language, `[PENDING OWNER O3: ...]`. Do not ship a template with the marker in it; replace it or remove
the line.

Anti-enumeration: the texts never say "your account", "already registered" or "no account found". The sign-up mail says
"Someone used this email address to create a Mise account", which is true for any recipient. The reset mail says "We
received a request", which is true whether or not a person typed it.

No pricing, plan or payment wording.

### 5.1 Confirm sign-up (one template)

Subject: `Confirm your email for Mise / Xác nhận email của bạn cho Mise`

```
ENGLISH

Hello,

Someone used this email address to create a Mise account. To finish, confirm your email:

[ Confirm my email ]   -> {{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email

Open the link on any device. You will tap a button there to confirm. Links expire after a short time and work once.

Or type this code in the Mise app: {{ .Token }}

If this wasn't you, ignore this email. Nothing happens unless the link is opened or the code is used.

About your data: your files stay on your device. Your account keeps only what signing in needs.

If the button doesn't work, copy this address into your browser:
{{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email

[PENDING OWNER O3: link to the privacy note, and contact address for questions]

------------------------------

TIẾNG VIỆT

Xin chào,

Có người đã dùng địa chỉ email này để tạo tài khoản Mise. Để hoàn tất, hãy xác nhận email của bạn:

[ Xác nhận email của tôi ]   -> {{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email

Bạn có thể mở liên kết trên bất kỳ thiết bị nào, rồi bấm nút xác nhận ở đó. Liên kết chỉ có hiệu lực trong thời gian ngắn và chỉ dùng được một lần.

Hoặc nhập mã này trong ứng dụng Mise: {{ .Token }}

Nếu không phải bạn, hãy bỏ qua email này. Sẽ không có gì xảy ra nếu liên kết không được mở hoặc mã không được dùng.

Về dữ liệu của bạn: tệp của bạn luôn ở trên thiết bị của bạn. Tài khoản chỉ giữ những gì cần cho việc đăng nhập.

Nếu nút không hoạt động, hãy sao chép địa chỉ này vào trình duyệt:
{{ .SiteURL }}/account/confirm?token_hash={{ .TokenHash }}&type=email

[PENDING OWNER O3: liên kết đến thông báo quyền riêng tư, và địa chỉ liên hệ khi có câu hỏi]

Mise
```

### 5.2 Reset password (one template)

Subject: `Reset your Mise password / Đặt lại mật khẩu Mise của bạn`

```
ENGLISH

Hello,

We received a request to reset the Mise password for this email address. To choose a new password:

[ Choose a new password ]   -> {{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery

Open the link on any device. It expires after a short time and works once.

Or type this code in the Mise app: {{ .Token }}

If you didn't ask for this, ignore this email. Your password stays the same.

If the button doesn't work, copy this address into your browser:
{{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery

[PENDING OWNER O3: link to the privacy note, and contact address for questions]

------------------------------

TIẾNG VIỆT

Xin chào,

Mise nhận được yêu cầu đặt lại mật khẩu cho địa chỉ email này. Để chọn mật khẩu mới:

[ Chọn mật khẩu mới ]   -> {{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery

Bạn có thể mở liên kết trên bất kỳ thiết bị nào. Liên kết chỉ có hiệu lực trong thời gian ngắn và chỉ dùng được một lần.

Hoặc nhập mã này trong ứng dụng Mise: {{ .Token }}

Nếu bạn không yêu cầu, hãy bỏ qua email này. Mật khẩu của bạn vẫn như cũ.

Nếu nút không hoạt động, hãy sao chép địa chỉ này vào trình duyệt:
{{ .SiteURL }}/account/reset?token_hash={{ .TokenHash }}&type=recovery

[PENDING OWNER O3: liên kết đến thông báo quyền riêng tư, và địa chỉ liên hệ khi có câu hỏi]

Mise
```

### 5.3 Unused types (stray-trigger text)

Same bilingual layout, no link, no code. Use for magic link, change email, invite and reauthentication.

Subject: `A message from Mise / Một thông báo từ Mise`

```
This message was sent by mistake. You don't need to do anything.

Thông báo này được gửi nhầm. Bạn không cần làm gì cả.

Mise
```

### 5.4 Notes for SA1

- Wording of the code line is `Or type this code in the Mise app:` / `Hoặc nhập mã này trong ứng dụng Mise:` as in docs/11 §5.3.
  The VI is natural as written; the owner confirms (V8 below).
- The older line "Open the link on the device you use for Mise" is removed on purpose: the link now works on any device.
- The UX spec (S3) says an already-registered email gets "a sensible message by email". Supabase has no template for
  that by default, so it is **not drafted here**. If SA1 finds a way to send one, ask me for a third template with the same rules.

### 5.5 New owner questions from this revision

| # | Question | My choice | Alternative |
|---|---|---|---|
| V8 | VI for "Or type this code in the Mise app" | `Hoặc nhập mã này trong ứng dụng Mise` | `Hoặc điền mã này vào ứng dụng Mise` |
| V9 | VI for the code field and screen title | `Mã` / `Nhập mã` | `Mã xác nhận` / `Nhập mã xác nhận` |
| Q5 | Block order in the bilingual emails | English first | Vietnamese first |
