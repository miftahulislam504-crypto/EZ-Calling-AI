import test from 'node:test';
import assert from 'node:assert/strict';
import { digitsToBangla, numberToBanglaWords, spokenAmount, spokenItemSummary, spokenOrderNumber } from '../../apps/api/src/common/bangla.mjs';

test('numbers are spoken with Bangla grouping and the irregular words below one hundred', () => {
  const cases = [[0, 'শূন্য'], [7, 'সাত'], [10, 'দশ'], [19, 'ঊনিশ'], [21, 'একুশ'], [45, 'পঁয়তাল্লিশ'], [99, 'নিরানব্বই'], [100, 'একশো'], [250, 'দুইশো পঞ্চাশ'], [999, 'নয়শো নিরানব্বই'],
    [1000, 'এক হাজার'], [1200, 'এক হাজার দুইশো'], [99999, 'নিরানব্বই হাজার নয়শো নিরানব্বই'], [100000, 'এক লাখ'], [1_234_567, 'বারো লাখ চৌত্রিশ হাজার পাঁচশো সাতষট্টি'], [10_000_000, 'এক কোটি']];
  for (const [n, words] of cases) assert.equal(numberToBanglaWords(n), words, String(n));
});

test('every number below one hundred has its own distinct word', () => {
  const words = Array.from({ length: 100 }, (_, i) => numberToBanglaWords(i));
  assert.equal(new Set(words).size, 100);
  assert.ok(words.every((w) => w.length > 0 && !w.includes('undefined')));
});

test('numbers that cannot be spoken are refused rather than misread', () => {
  assert.throws(() => numberToBanglaWords(-1), RangeError);
  assert.throws(() => numberToBanglaWords(1e12), RangeError);
  assert.throws(() => numberToBanglaWords(Number.NaN), RangeError);
});

test('order numbers are read digit by digit and shortened when long', () => {
  assert.equal(digitsToBangla('10001'), 'এক, শূন্য, শূন্য, শূন্য, এক');
  assert.equal(spokenOrderNumber('ORD-10001'), 'এক, শূন্য, শূন্য, শূন্য, এক');
  assert.equal(spokenOrderNumber('ORD-1234567890123'), digitsToBangla('890123'), 'long references use the last six digits');
  assert.equal(spokenOrderNumber('ABC'), '', 'no digits means no spoken number');
});

test('amounts include the currency word and paisa', () => {
  assert.equal(spokenAmount(120000, 'BDT'), 'এক হাজার দুইশো টাকা');
  assert.equal(spokenAmount(99950, 'BDT'), 'নয়শো নিরানব্বই টাকা পঞ্চাশ পয়সা');
  assert.equal(spokenAmount(5000, 'USD'), 'পঞ্চাশ ডলার');
});

test('one or two items are named, more are counted', () => {
  assert.equal(spokenItemSummary([{ name: 'Product A', quantity: 2 }]), 'Product A দুইটি');
  assert.equal(spokenItemSummary([{ name: 'A', quantity: 1 }, { name: 'B', quantity: 3 }]), 'A একটি এবং B তিনটি');
  assert.equal(spokenItemSummary([{ name: 'A', quantity: 1 }, { name: 'B', quantity: 1 }, { name: 'C', quantity: 1 }, { name: 'D', quantity: 1 }]), 'চারটি পণ্য');
});
