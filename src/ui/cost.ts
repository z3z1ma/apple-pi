// Every visible agent prints its spend on live updates. Share the two fixed
// formats across rows instead of negotiating the locale for every value.
const cents = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const subcent = new Intl.NumberFormat("en-US", { minimumFractionDigits: 4, maximumFractionDigits: 4 });
export const dollars = (n: number) => `$${(n > 0 && n < 0.01 ? subcent : cents).format(n)}`;
