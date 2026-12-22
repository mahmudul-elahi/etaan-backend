import type { Settings } from '@src/modules/content/content.schemas.js';
import { holdTimes } from '@src/modules/checkout/holds.js';

const rules = {
  guestHoldMinutes: 10,
  maxHoldMinutes: 30,
} as Settings['checkout'];
const at = (minute: number) =>
  new Date(Date.UTC(2026, 11, 22, 12, 0) + minute * 60_000);

describe('holdTimes', () => {
  it('gives a guest a few minutes from each screen, up to the limit', () => {
    const first = holdTimes(null, false, rules, at(0));
    expect(first.heldUntil).toEqual(at(10));
    const second = holdTimes(first, false, rules, at(9));
    expect(second.heldUntil).toEqual(at(19));
    const third = holdTimes(second, false, rules, at(18));
    const last = holdTimes(third, false, rules, at(27));
    expect(last).toEqual({ holdStartedAt: at(0), heldUntil: at(30) });
  });

  it('gives a customer the limit at once, and no more for coming back', () => {
    const first = holdTimes(null, true, rules, at(0));
    expect(first.heldUntil).toEqual(at(30));
    expect(holdTimes(first, true, rules, at(20))).toEqual(first);
  });

  it('starts anew when the hold ran out', () => {
    const old = holdTimes(null, false, rules, at(0));
    expect(holdTimes(old, false, rules, at(10))).toEqual({
      holdStartedAt: at(10),
      heldUntil: at(20),
    });
  });
});
