// Premium and maturity calculator. Pure figures, no page code.
//
// PREMIUMS: LIC's sales brochures in force from 22 Sep 2025 give sample yearly premiums for a sum
// assured of 2 lakh, with the 2% yearly rebate already taken off and no GST. LIC does not publish its
// full tables, so ages and terms in between are worked out from the nearest published ones.
// BONUS: LIC's reversionary bonus rates declared at the 31 March 2021 valuation (sum assured above
// 1 lakh) for the earlier version of each plan: the latest official table found. Agents can change it.
import { MONTHS } from './logic.js';

const band = (to15, to20, over) => ({ term }) => (term <= 15 ? to15 : term <= 20 ? to20 : over);
const steps = [[450000, 5000], [900000, 50000], [Infinity, 100000]]; // sum assured up to, in multiples of

export const PLANS = {
  715: {
    name: 'New Jeevan Anand', terms: [15, 35], ages: [18, 50], maxMaturity: 75, steps,
    rebates: [[1000000, 4], [500000, 2.5]], bonus: band(37, 42, 46),
    columns: [15, 25, 35],
    sample: { 20: [16229, 9339, 6517], 30: [16885, 9810, 6968], 40: [18012, 10711, 7918], 50: [19914, 12397] },
  },
  714: {
    name: 'New Endowment', terms: [15, 35], ages: [8, 50], maxMaturity: 75, steps,
    rebates: [[1000000, 4], [500000, 2.5]], bonus: band(35, 39, 45),
    columns: [15, 25, 35],
    sample: { 20: [14543, 8369, 5949], 30: [14592, 8497, 6213], 40: [14847, 8987, 6958] },
  },
  736: {
    name: 'Jeevan Labh', paying: { 16: 10, 21: 15, 25: 16 }, ages: [8, { 16: 59, 21: 54, 25: 50 }], maxMaturity: 75,
    steps: [[450000, 10000], [Infinity, 25000]],
    rebates: [[1500000, 3.5], [1000000, 3], [500000, 2]], bonus: ({ term }) => ({ 16: 40, 21: 44, 25: 47 })[term],
    columns: [16, 21, 25],
    sample: { 20: [17718, 11623, 9908], 30: [17767, 11701, 10025], 40: [18012, 12054, 10476], 50: [18855, 13083, 11682] },
  },
  // Whole life: the choice is the paying term, and the policy runs to age 100.
  745: {
    name: 'Jeevan Umang', wholeLife: true, paying: { 15: 15, 20: 20, 25: 25, 30: 30 }, ages: [1, { 15: 55, 20: 50, 25: 45, 30: 40 }],
    steps: [[450000, 25000], [900000, 50000], [Infinity, 100000]],
    rebates: [[2500000, 4], [1000000, 3.5], [500000, 2.5]],
    bonus: ({ term, age }) => {
      const years = 100 - age;
      return { 15: [48, 57, 64], 20: [47, 52, 59, 67], 25: [46, 47, 53, 62], 30: [null, 46, 47, 57] }[term][years <= 55 ? 0 : years <= 70 ? 1 : years <= 85 ? 2 : 3] ?? null;
    },
    columns: [15, 20, 25, 30],
    sample: { 20: [16542, 11407, 8536, 6840], 30: [16542, 11407, 8595, 7027], 40: [16542, 11476, 9036, 7664], 50: [16542, 12368] },
  },
};

// The two published points around x, and how far x lies from the first to the second.
function around(points, x, scale = v => v) {
  if (x < points[0] || x > points.at(-1)) return null;
  const hi = points.findIndex(p => p >= x), lo = points[hi] === x ? hi : hi - 1;
  return { lo, hi, at: lo === hi ? 0 : (scale(x) - scale(points[lo])) / (scale(points[hi]) - scale(points[lo])) };
}

// Yearly rate per 1,000 before rebates, or null where the brochure has nothing to work from.
export function tabularRate(planNo, age, term) {
  const { sample, columns } = PLANS[planNo];
  const ages = Object.keys(sample).map(Number);
  const a = around(ages, age), t = around(columns, term, v => 1 / v); // premiums follow 1/term closely
  if (!a || !t) return null;
  const cell = (row, col) => { const v = sample[ages[row]][col]; return v ? Math.round(v / 0.98 / 200 * 20) / 20 : NaN; };
  const mix = (x, y, at) => (at ? x + (y - x) * at : x);
  const row = i => mix(cell(i, t.lo), cell(i, t.hi), t.at);
  const rate = mix(row(a.lo), row(a.hi), a.at);
  return Number.isNaN(rate) ? null : { rate, exact: !a.at && !t.at };
}

const rupees = n => n.toLocaleString('en-IN');

// input: { plan, age, term, sum, mode, premium?, bonus?, fab? }. Blank optional figures use LIC's.
export function quote({ plan, age, term, sum, mode, premium, bonus, fab }) {
  const p = PLANS[plan];
  const [minAge, max] = p.ages, maxAge = typeof max === 'object' ? max[term] : max;
  if (!Number.isInteger(age) || age < minAge || age > maxAge) return { error: `Age must be ${minAge} to ${maxAge} for this plan and term.` };
  if (p.terms && !(Number.isInteger(term) && term >= p.terms[0] && term <= p.terms[1])) return { error: `Term must be ${p.terms[0]} to ${p.terms[1]} years.` };
  if (p.maxMaturity && age + term > p.maxMaturity) return { error: `The policy must end by age ${p.maxMaturity}. The longest term at age ${age} is ${p.maxMaturity - age} years.` };
  if (!(sum >= 200000)) return { error: 'The smallest sum assured is ₹2,00,000.' };
  const multiple = p.steps.find(([to]) => sum <= to)[1];
  if (sum % multiple) return { error: `At this level the sum assured must be in multiples of ₹${rupees(multiple)}.` };

  if (p.wholeLife && age + term < 18) return { error: 'Premiums must run until at least age 18.' };

  const table = tabularRate(plan, age, term);
  const rebate = p.rebates.find(([from]) => sum >= from)?.[1] ?? 0;
  const modeRebate = { yearly: 0.02, 'half-yearly': 0.01 }[mode] ?? 0;
  const perYear = 12 / MONTHS[mode];
  const worked = table && Math.round((table.rate * (1 - modeRebate) - rebate) * sum / 1000 / perYear);
  const instalment = premium || worked;
  const paying = p.paying?.[term] ?? term;
  const years = p.wholeLife ? 100 - age : term;
  const bonusRate = bonus ?? p.bonus({ term, age });
  const bonusTotal = bonusRate == null ? null : bonusRate * sum / 1000 * years;
  const fabTotal = (fab ?? 0) * sum / 1000;
  return {
    instalment, source: premium ? 'entered' : !table ? null : table.exact ? 'brochure' : 'estimate',
    paying, years, paid: instalment ? instalment * perYear * paying : null,
    bonusRate, bonusTotal, fabTotal, maturity: bonusTotal == null ? null : sum + bonusTotal + fabTotal, maturityAge: age + years,
    ...(p.wholeLife && { income: sum * 0.08, incomeFrom: age + paying, incomeYears: years - paying }),
  };
}
