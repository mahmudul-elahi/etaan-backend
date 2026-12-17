import { AlphaSmsSender } from '@src/integrations/sms/alpha-sms.sender.js';
import { SmsDeliveryError } from '@src/integrations/sms/sms-sender.js';

describe('AlphaSmsSender', () => {
  const fetchMock = vi.spyOn(globalThis, 'fetch');
  const sender = new AlphaSmsSender({ apiKey: 'key-123', senderId: 'ETAAN' });
  const reply = (body: unknown, status = 200) =>
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), { status }),
    );

  afterEach(() => fetchMock.mockReset());

  it('posts the form Alpha expects, with the number as 880…', async () => {
    reply({
      error: 0,
      msg: 'Request successfully submitted',
      data: { request_id: 42 },
    });
    await sender.send('+8801712345678', 'Your code is 123456');

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.sms.net.bd/sendsms');
    expect(init?.method).toBe('POST');
    expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
      api_key: 'key-123',
      msg: 'Your code is 123456',
      to: '8801712345678',
      sender_id: 'ETAAN',
    });
  });

  it('accepts error "0" as a string', async () => {
    reply({ error: '0', msg: 'ok' });
    await expect(sender.send('+8801712345678', 'hi')).resolves.toBeUndefined();
  });

  it('throws with the reason on an error code', async () => {
    reply({ error: 417, msg: 'Insufficient balance' });
    await expect(sender.send('+8801712345678', 'hi')).rejects.toMatchObject({
      name: 'SmsDeliveryError',
      code: 417,
      message: expect.stringContaining('Insufficient balance'),
    });
  });

  it('throws when the gateway is unreachable or answers non-JSON', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));
    await expect(sender.send('+8801712345678', 'hi')).rejects.toBeInstanceOf(
      SmsDeliveryError,
    );

    fetchMock.mockResolvedValueOnce(
      new Response('<html>502</html>', { status: 502 }),
    );
    await expect(sender.send('+8801712345678', 'hi')).rejects.toBeInstanceOf(
      SmsDeliveryError,
    );
  });
});
