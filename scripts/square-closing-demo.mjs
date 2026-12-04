import { isSquareClosingReport, parseSquareSalesReport } from '../src/lib/closing/squareReport.ts';

if (!isSquareClosingReport('Square Reports <noreply@messaging.squareup.com>', 'Square Sales Report: Dec 4')) {
  throw new Error('Unexpected sender or report subject');
}
const square = parseSquareSalesReport(`
Sales Report
Thaiphoon restaurant
Reported on Dec 04, 2026 9:14 PM PST
Dec 04, 2026 2:22 PM - 9:13 PM
All Employees
All Devices
SALES
Covers 31
Gross Sales $1,010.00
Service Charges $30.00
Net Sales $1,000.00
Tips $120.01
Total $1,200.00
`);

const crew = ['Sample Alex', 'Sample Sam', 'Sample Taylor'];
const additionalTipsCents = 2001;
const demoPoolCents = square.tipsCents + additionalTipsCents;
const baseCents = Math.floor(demoPoolCents / crew.length);
const remainder = demoPoolCents % crew.length;
const usd = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
console.log(JSON.stringify({
  mode: 'DEMO ONLY · Fictional data and example equal split',
  period: square.period,
  netSales: usd(square.netSalesCents),
  squareTips: usd(square.tipsCents),
  confirmedAdditionalTips: usd(additionalTipsCents),
  serviceChargesShownSeparately: usd(square.serviceChargesCents),
  illustrativePool: usd(demoPoolCents),
  illustrativeShares: crew.map((name, index) => ({ name, amount: usd(baseCents + Number(index < remainder)) })),
}, null, 2));
