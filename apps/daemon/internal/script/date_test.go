package script

import (
	"path/filepath"
	"testing"
)

func TestSourceDateAPIs(t *testing.T) {
	resources, err := filepath.Abs("../../dist")
	if err != nil {
		t.Fatal(err)
	}
	engine := New(resources)
	defer engine.Close()
	_, err = engine.Run(t.Context(), "execute", Object{"kind": "eval", "script": `
const {parseDate, parseRelativeDate} = await import('@newsnext/sdk/source')
function check(actual, expected) {
  if (!Object.is(actual, expected)) throw new Error('Got ' + actual + ', expected ' + expected)
}
const reference = new Date('2025-08-31T12:00:00.123Z')
const shanghai = 'Asia/Shanghai'
check(parseRelativeDate('昨天 16:30', shanghai, reference), Date.parse('2025-08-30T08:30:00.000Z'))
check(parseRelativeDate('2025年8月31日', shanghai, reference), Date.parse('2025-08-30T16:00:00.000Z'))
check(parseRelativeDate('8月31日 16:30', shanghai, reference), Date.parse('2025-08-31T08:30:00.000Z'))
const newYear = new Date('2025-12-31T16:05:00Z')
check(parseRelativeDate('12-31 23:59', shanghai, newYear), Date.parse('2025-12-31T15:59:00.000Z'))
check(parseRelativeDate('12月31日', shanghai, newYear), Date.parse('2025-12-30T16:00:00.000Z'))
check(parseRelativeDate('01-01 09:00', shanghai, newYear), Date.parse('2026-01-01T01:00:00.000Z'))
check(parseRelativeDate('10分钟前', shanghai, reference), Date.parse('2025-08-31T11:50:00.123Z'))
check(parseRelativeDate('3天', shanghai, reference), Date.parse('2025-08-28T12:00:00.123Z'))
check(parseRelativeDate('2小时', shanghai, reference), Date.parse('2025-08-31T10:00:00.123Z'))
check(parseRelativeDate('2小时后', shanghai, reference), Date.parse('2025-08-31T14:00:00.123Z'))
check(parseRelativeDate('02-29', shanghai, reference), undefined)
check(parseRelativeDate('2025-02-29'), undefined)
check(parseDate('2025-02-29', {timezone:shanghai}), undefined)
check(parseDate('2025-02-29', {format:'yyyy-MM-dd'}), undefined)
check(parseRelativeDate('Today 08:00', undefined, reference), Date.parse('2025-08-31T08:00:00.000Z'))
check(parseRelativeDate('now', 'UTC', new Date(0)), 0)
check(parseRelativeDate('now', 'UTC', new Date(NaN)), undefined)
check(parseRelativeDate('invalid'), undefined)
const before = Date.now()
const impliedNow = parseRelativeDate('5m') + 300000
check(impliedNow >= before && impliedNow <= Date.now(), true)
check(parseRelativeDate('1970-01-01T08:00:00+08:00', shanghai), 0)
check(parseDate('1970-01-01 08:00', {format:'yyyy-MM-dd HH:mm'}), 0)
check(parseDate('2025年2月3日', {format:'yyyy年MM月dd日', timezone:shanghai}), Date.UTC(2025, 1, 2, 16))
check(parseDate('2025年2月30日', {format:'yyyy年MM月dd日', timezone:shanghai}), undefined)
check(parseDate('2025-08-31 12:00:00', {timezone:shanghai}), Date.UTC(2025, 7, 31, 4))
check(parseDate('Aug 31 2025 12:30', {timezone:shanghai}), Date.UTC(2025, 7, 31, 4, 30))
check(parseDate('Aug 31 2025 12:30', {format:'yyyy-MM-dd HH:mm', timezone:shanghai}), undefined)
check(parseDate('2025-08-31 1:2 pm', {format:'yyyy-MM-dd h:mm a', timezone:shanghai}), Date.UTC(2025, 7, 31, 5, 2))
check(parseDate('2025-08-31 12:00:00', {timezone:'UTC'}), Date.UTC(2025, 7, 31, 12))
check(parseDate('2025-08-31T12:00:00-03:00', {timezone:shanghai}), Date.UTC(2025, 7, 31, 15))
for (const run of [
  () => parseRelativeDate('now', 'Mars/Olympus_Mons'),
  () => parseDate('2025-08-31', {timezone:'Mars/Olympus_Mons'}),
]) {
  let error
  try { run() } catch (e) { error = e }
  check(error instanceof RangeError, true)
  check(error.message, 'Invalid IANA timezone: Mars/Olympus_Mons')
}
for (const input of [
  '2025-02-29', '2025-04-31T12:00:00+08:00', '2024-02-30', '1900-02-29',
  '2025/2/29', '02/29/2025', 'Feb 29 2025', '29 Feb 2025 00:00:00 GMT',
  'Feb. 29, 2025', 'Feb, 29 2025', '29, Feb 2025', 'Feb/29/2025', '2025/Feb/29', '2025 2 29', '2025,2,29',
]) {
  check(parseDate(input), undefined)
}
for (const input of [
  '2024-02-29', '2000-02-29', '2025-04-30', '2025-01-31', '2025-01-31T23:30:00-05:00',
  '2025-02-28T24:00:00Z', 'Feb. 29, 2024', '29 Feb 2000 00:00:00 GMT', 'Tue Apr 30 09:28:59 +0000 2024',
  '28 Feb 29 00:00:00 GMT', '15-Feb-30', '2025-02-28 (Feb 30)',
]) {
  check(parseDate(input), Date.parse(input))
}
check(parseDate('1970-01-01T00:00:00Z'), 0)
check(parseDate('invalid'), undefined)
let calls = 0
__newsnextProcessing.dateToMs = (...args) => {
  check(args.length, 1)
  check(args[0], '2025-01-01')
  calls++
  return 42
}
check(parseDate('2025-01-01'), 42)
check(calls, 1)
`}, t.TempDir(), Host{}, nil)
	if err != nil {
		t.Fatal(err)
	}
}
