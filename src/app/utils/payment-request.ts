export function localDate(date = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function paymentRequest() {
  return { requestKey: crypto.randomUUID() as string, collectionDate: localDate() };
}
