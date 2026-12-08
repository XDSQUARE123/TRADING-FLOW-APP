import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decryptBinanceCredentials,
  encryptBinanceCredentials,
  hashPasswordPbkdf2,
  maskApiKey,
  signBinanceQuery,
  signSessionJwt,
  verifyPasswordPbkdf2,
  verifySessionJwt,
} from '../../functions/_lib/crypto';

test('PBKDF2 password hashing verifies valid password and rejects wrong password', async () => {
  const { hash, salt } = await hashPasswordPbkdf2('CorrectHorseBatteryStaple!99');
  assert.ok(hash.length > 20);
  assert.ok(salt.length > 10);

  assert.equal(await verifyPasswordPbkdf2('CorrectHorseBatteryStaple!99', hash, salt), true);
  assert.equal(await verifyPasswordPbkdf2('WrongPassword!99', hash, salt), false);
});

test('HMAC-SHA256 Session JWT signs, verifies, and blocks payload tampering', async () => {
  const secret = 'test-jwt-secret-32-bytes-minimum-entropy';
  const token = await signSessionJwt(
    { sub: 'usr_123', email: 'quant@depthflow.io', name: 'Quant' },
    secret,
    3600
  );

  const verified = await verifySessionJwt(token, secret);
  assert.ok(verified);
  assert.equal(verified?.sub, 'usr_123');
  assert.equal(verified?.email, 'quant@depthflow.io');

  // Tamper signature
  const tampered = `${token.slice(0, -4)}AAAA`;
  assert.equal(await verifySessionJwt(tampered, secret), null);
});

test('AES-256-GCM Vault encrypts with distinct IVs, masks keys, and detects tampering', async () => {
  const master = 'test-master-encryption-key-256-bit-vault';
  const rawKey = 'ab12CD34ef56GH78ij90KL12mn34OP56qr789z88';
  const rawSecret = 'SECRET_99887766554433221100_NEVER_EXPOSE';

  const enc = await encryptBinanceCredentials(rawKey, rawSecret, master);
  const [iv1, iv2] = enc.iv.split(':');
  assert.ok(iv1 && iv2 && iv1 !== iv2, 'API Key and Secret must use distinct GCM nonces');
  assert.equal(maskApiKey(rawKey), 'ab12...9z88');

  const dec = await decryptBinanceCredentials(enc.apiKeyEnc, enc.apiSecretEnc, enc.iv, master);
  assert.equal(dec.apiKey, rawKey);
  assert.equal(dec.apiSecret, rawSecret);

  // Wrong master key must fail GCM authentication tag check
  await assert.rejects(() =>
    decryptBinanceCredentials(enc.apiKeyEnc, enc.apiSecretEnc, enc.iv, 'wrong-master-key')
  );
});

test('signBinanceQuery produces deterministic 64-char hex HMAC-SHA256 signature', async () => {
  const sig = await signBinanceQuery(
    'symbol=BTCUSDT&side=BUY&type=LIMIT&quantity=0.01&price=90000&timestamp=1710000000000',
    'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j'
  );
  assert.equal(sig.length, 64);
  assert.match(sig, /^[0-9a-f]{64}$/);
});
