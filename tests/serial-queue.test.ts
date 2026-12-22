import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSerialQueue } from '../src/serial-queue.ts';
import { tick } from './helpers.ts';

test('jobs never overlap and a failure does not stop the queue', async () => {
    const enqueue = createSerialQueue();
    const log: string[] = [];
    const job = (name: string, fails = false) => async () => {
        log.push(`${name} start`);
        await tick(5);
        log.push(`${name} end`);
        if (fails) throw new Error(name);
        return name;
    };
    const results = await Promise.allSettled([enqueue(job('a')), enqueue(job('b', true)), enqueue(job('c'))]);
    assert.deepEqual(log, ['a start', 'a end', 'b start', 'b end', 'c start', 'c end']);
    assert.deepEqual(results.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled']);
});
