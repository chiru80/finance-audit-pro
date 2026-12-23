export interface Dispatch {
  event_key: string;
  profile_id: string;
  kind: 'receipt' | 'due' | 'overdue' | 'statement' | 'summary';
  language: 'en' | 'te';
  phone: string;
  day: string;
  amount: number;
  balance: number;
  receipt_id: string | null;
}
export function chatId(phone: string) {
  const digits = phone.startsWith('+')
    ? phone.slice(1)
    : phone.length === 10
      ? '91' + phone
      : phone;
  if (!/^[1-9]\d{9,14}$/.test(digits)) throw new Error('Invalid phone');
  return digits + '@c.us';
}
export function message(job: Dispatch) {
  const te = job.language === 'te';
  const money = (n: number) =>
    '₹' + (n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const amount = money(job.amount),
    balance = money(job.balance);
  const text = {
    receipt: te
      ? 'చెల్లింపు అందింది ' + amount + '\nరసీదు ' + job.receipt_id
      : 'Payment received ' + amount + '\nReceipt ' + job.receipt_id,
    due: te ? 'ఈరోజు చెల్లించాల్సిన వాయిదా ' + amount : 'Installment due today ' + amount,
    overdue: te ? 'గడువు దాటిన బకాయి ' + amount : 'Past due ' + amount,
    statement: te
      ? 'నేటి వరకు బకాయి ' + amount + '\nమొత్తం బకాయి ' + balance
      : 'Due through today ' + amount + '\nTotal outstanding ' + balance,
    summary: te
      ? 'నేటి వసూళ్లు ' + amount + '\nనేటి వరకు బకాయి ' + balance
      : 'Collected today ' + amount + '\nRemaining due through today ' + balance,
  };
  return ['Finance Audit Pro', job.day, text[job.kind]].join('\n');
}
