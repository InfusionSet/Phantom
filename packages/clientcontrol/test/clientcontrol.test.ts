import { createHmac } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  ackText,
  ClientControl,
  ClientControlError,
  DOC,
  envelopeText,
  gcmOpen,
  gcmSeal,
  hmacHex,
  keyExchangeText,
  messageText,
  parseSetupCode,
  SetupCodeError,
  signatureMatches,
  type Pairing,
  type PairingStore,
  type SignedEnvelope,
} from '../src/index.js';
import { FakeMaster, MemorySettings } from './fake-master.js';

describe('primitives', () => {
  it('HMAC-SHA256 gives the published answer (RFC 4231, test case 2)', () => {
    expect(hmacHex(Buffer.from('Jefe'), 'what do ya want for nothing?')).toBe(
      '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
    );
  });

  it('compares signatures exactly, case included', () => {
    const key = Buffer.alloc(32, 7);
    const sig = hmacHex(key, 'abc');
    expect(signatureMatches(key, 'abc', sig)).toBe(true);
    expect(signatureMatches(key, 'abc', sig.toUpperCase())).toBe(false);
    expect(signatureMatches(key, 'abd', sig)).toBe(false);
    expect(signatureMatches(key, 'abc', 42)).toBe(false);
  });

  it('opens what AES-GCM sealed and refuses a changed byte', () => {
    const key = Buffer.alloc(32, 1);
    const { iv, sealed } = gcmSeal(key, Buffer.from('hello'));
    expect(gcmOpen(key, iv, sealed)?.toString()).toBe('hello');
    sealed[0] = (sealed[0] ?? 0) ^ 1;
    expect(gcmOpen(key, iv, sealed)).toBeUndefined();
  });
});

describe('the signed texts', () => {
  const e: Omit<SignedEnvelope, 'signature'> = {
    clientId: 'c1',
    counter: 3,
    timestamp: 1796400000000,
    validUntil: 1796400008000,
    wantsAck: true,
    type: 'ping',
    payload: '{"type":"ping"}',
  };

  it('join the fields in the protocol order, with | between', () => {
    expect(envelopeText(e)).toBe('c1|3|1796400000000|1796400008000|true|ping|{"type":"ping"}');
    expect(
      ackText({
        clientId: 'c1',
        commandCounter: 3,
        phase: 'Done',
        status: 'Ok',
        timestamp: 5,
      }),
    ).toBe('c1|3|Done|Ok|||5');
    expect(
      keyExchangeText({ clientId: 'c1', clientPublicKey: 'A', masterPublicKey: 'B', timestamp: 9 }),
    ).toBe('c1|A|B|||9');
  });

  it('put the message type first', () => {
    expect(messageText({ bolusId: 5, type: 'bolus_commit' })).toBe(
      '{"type":"bolus_commit","bolusId":5}',
    );
  });

  it('sign with the raw secret bytes', () => {
    const secret = Buffer.from('00'.repeat(31) + '01', 'hex');
    const want = createHmac('sha256', secret).update(envelopeText(e)).digest('hex');
    expect(hmacHex(secret, envelopeText(e))).toBe(want);
  });
});

describe('setup codes', () => {
  it('reads one and refuses what is not one', () => {
    const code = parseSetupCode(
      JSON.stringify({ type: 'aaps-client-setup', v: 1, url: 'https://ns', token: 't', name: 'x' }),
    );
    expect(code.pairing).toBeUndefined();
    expect(() => parseSetupCode('{}')).toThrow(SetupCodeError);
    expect(() => parseSetupCode('nope')).toThrow(SetupCodeError);
    expect(() =>
      parseSetupCode(JSON.stringify({ type: 'aaps-client-setup', v: 2, url: 'u', token: 't' })),
    ).toThrow(SetupCodeError);
  });
});

class MemoryStore implements PairingStore {
  value: Pairing | undefined;
  async read() {
    return this.value === undefined ? undefined : (structuredClone(this.value) as Pairing);
  }
  async write(p: Pairing | undefined) {
    this.value = p === undefined ? undefined : (structuredClone(p) as Pairing);
  }
}

describe('a client and the main phone', () => {
  let clock: number;
  let ns: MemorySettings;
  let master: FakeMaster;
  let store: MemoryStore;
  let client: ClientControl;
  const now = () => clock;
  const sleep = async (ms: number) => {
    clock += ms;
    await new Promise((r) => setImmediate(r));
  };
  const make = () =>
    new ClientControl(ns, store, { now, sleep, pinRounds: 1000, keyWaitMs: 10_000 });

  beforeEach(async () => {
    clock = 1_796_400_000_000;
    ns = new MemorySettings();
    master = new FakeMaster(ns, now);
    store = new MemoryStore();
    client = make();
    await client.load();
  });

  it('pairs by PIN, swaps the secret for a lasting one, and pings', async () => {
    const { pin, clientId } = await master.offer('Caregiver');
    const r = await client.pairWithPin(pin);
    expect(r.status).toBe('Ok');
    expect(client.state).toMatchObject({
      paired: true,
      clientId,
      role: 'Caregiver',
      confirmed: true,
    });
    expect(master.received.map((m) => m.type)).toEqual(['hello', 'ping']);
    // the hello carried a 65-byte uncompressed P-256 point
    const pub = Buffer.from(String(master.received[0]?.payload['publicKey']), 'base64');
    expect(pub.length).toBe(65);
    expect(pub[0]).toBe(4);
    // the offer and the key answer are gone; the secret moved on
    expect(ns.docs.has(`${DOC.offerPrefix}${clientId}`)).toBe(false);
    expect(ns.docs.has(DOC.key(clientId))).toBe(false);
    expect(store.value?.previousSecretHex).toBeNull();
    expect(master.clients.get(clientId)?.secret.toString('hex')).toBe(store.value?.secretHex);
  });

  it('refuses a wrong PIN and an expired offer', async () => {
    const { pin } = await master.offer();
    const wrong = pin === '00000000' ? '11111111' : '00000000';
    await expect(client.pairWithPin(wrong)).rejects.toMatchObject({ code: 'WrongPin' });
    clock += 3 * 60_000;
    await expect(client.pairWithPin(pin)).rejects.toBeInstanceOf(ClientControlError);
    expect(client.state.paired).toBe(false);
  });

  it('prepares and commits once; a second commit delivers nothing', async () => {
    await client.pairWithPin((await master.offer()).pin);
    const done = await client.prepareAndCommit(() =>
      client.prepareBatch([{ type: 'bolus', insulin: 1.5 }]),
    );
    expect(done.preview?.lines[0]?.text).toBe('prepared batch_prepare');
    expect(done.commit?.status).toBe('Ok');
    expect(done.prepare.acks.map((a) => a.phase)).toContain('Done');
    const again = await client.commit(done.preview?.bolusId ?? 0);
    expect(again).toMatchObject({ status: 'Failed', reason: 'NoPendingBolus' });
  });

  it('stops after the preview when asked', async () => {
    await client.pairWithPin((await master.offer()).pin);
    const r = await client.prepareAndCommit(() => client.prepareWizard({ carbs: 40, bg: 140 }), {
      previewOnly: true,
    });
    expect(r.preview).toBeDefined();
    expect(r.commit).toBeUndefined();
    const wiz = master.received.find((m) => m.type === 'wizard_prepare')?.payload;
    expect(wiz).toMatchObject({ carbs: 40, bg: 140, useBg: true, percentage: 100 });
  });

  it('reports the main phone refusing by role or with control off', async () => {
    await client.pairWithPin((await master.offer('MealAssistant')).pin);
    const tt = await client.prepareBatch([
      { type: 'temp_target', reason: 'Activity', lowMgdl: 140, highMgdl: 140, durationMinutes: 60 },
    ]);
    expect(tt).toMatchObject({ status: 'Failed', reason: 'NotAllowedForRole' });
    master.controlEnabled = false;
    const carbs = await client.prepareBatch([{ type: 'bolus', carbs: 20 }]);
    expect(carbs).toMatchObject({ status: 'Failed', reason: 'ControlDisabled' });
  });

  it('gives up as unconfirmed when nothing answers, without sending again', async () => {
    await client.pairWithPin((await master.offer()).pin);
    master.silent = true;
    const before = store.value?.counterSent ?? 0;
    const r = await client.ping();
    expect(r).toMatchObject({ status: 'Unconfirmed', reason: 'NoReply' });
    expect(store.value?.counterSent).toBe(before + 1);
  });

  it('never reuses a counter, across a restart too', async () => {
    await client.pairWithPin((await master.offer()).pin);
    await client.ping();
    const restarted = make();
    await restarted.load();
    expect((await restarted.ping()).status).toBe('Ok');
    expect(master.refused).toEqual([]);
  });

  it('sends stop and dismiss without waiting', async () => {
    await client.pairWithPin((await master.offer()).pin);
    expect((await client.stopBolus()).status).toBe('Sent');
    expect((await client.dismissAlarm()).status).toBe('Sent');
    expect(master.received.map((m) => m.type).slice(-2)).toEqual(['stop_bolus', 'dismiss_alarm']);
  });

  it('keeps a Nightscout token handed over in the key exchange', async () => {
    master.handToken = 'aaps-phantom-abc';
    await client.pairWithPin((await master.offer()).pin);
    expect(client.nightscoutToken).toBe('aaps-phantom-abc');
  });

  it('pairs by setup code', async () => {
    const { clientId } = await master.offer();
    const c = master.clients.get(clientId);
    const code = JSON.stringify({
      type: 'aaps-client-setup',
      v: 1,
      url: 'https://ns.example.com',
      token: 'client-token',
      pairing: {
        v: 1,
        masterInstallId: 'master-1',
        clientId,
        secretHex: c?.secret.toString('hex'),
        expiresAt: clock + 60_000,
        role: 'Caregiver',
      },
    });
    const r = await client.pairWithSetupCode(code);
    expect(r.result.status).toBe('Ok');
    expect(r.token).toBe('client-token');
  });

  it('fails cleanly when the main phone never answers the hello', async () => {
    const { pin } = await master.offer();
    master.silent = true;
    await expect(client.pairWithPin(pin)).rejects.toMatchObject({ code: 'NoKeyExchange' });
    expect(client.state).toMatchObject({ paired: true, waitingForKeyExchange: true });
  });

  it('refuses commands before pairing', async () => {
    await expect(client.ping()).rejects.toMatchObject({ code: 'NotPaired' });
  });
});
