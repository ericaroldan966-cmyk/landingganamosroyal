import { mergeSentRefs, rememberHandedOffRef, refWasHandedOff, usableRef } from './src/lib/ref-once.ts';

const failures: string[] = [];
function assert(condition: unknown, message: string): void {
  if (!condition) failures.push(message);
}

assert(usableRef('11785', []) === '11785', 'an unused REF can be sent');
assert(usableRef('11785', ['11785']) === '', 'a REF already opened in WhatsApp cannot be sent again');
assert(usableRef('REF-11785', ['11785']) === '', 'display form of a sent REF is also blocked');
assert(refWasHandedOff(['11785'], '11785'), 'sent list remembers the REF');
assert(!refWasHandedOff(['11785'], '11786'), 'a different REF is still usable');
const next = rememberHandedOffRef(['11785'], '11801');
assert(next.join(',') === '11785,11801', 'the next send records the new REF');
assert(usableRef('11801', next) === '', 'the new REF cannot be reused after it is sent');
assert(usableRef('11785', rememberHandedOffRef([], '11785')) === '', 'an already sent REF stays blocked even if the API returns it again');
assert(mergeSentRefs([], ['11785']).join(',') === '11785', 'a stale empty list keeps a REF another tab already handed off');
assert(usableRef('11785', mergeSentRefs([], ['11785'])) === '', 'a merged sent list still blocks that REF');

if (failures.length) {
  console.error(failures.map((item) => 'FAIL ' + item).join('\n'));
  process.exit(1);
}
console.log('landing ref-once tests ok');
