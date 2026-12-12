import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 } });

test('saves, reopens, continues, and deletes a conversation locally', async ({
  context,
  page
}) => {
  await context.addCookies([
    {
      name: 'agent-please-test-session',
      value: '1',
      url: 'http://127.0.0.1:4180'
    }
  ]);
  await page.addInitScript(() => {
    class TestWebSocket {
      static readonly CONNECTING = 0;
      static readonly OPEN = 1;
      static readonly CLOSING = 2;
      static readonly CLOSED = 3;

      readyState = 0;
      binaryType = 'blob';
      onopen: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;
      onclose: ((event: CloseEvent) => void) | null = null;

      constructor() {
        Object.assign(window, { __agentPleaseTestSocket: this });
        setTimeout(() => {
          this.readyState = TestWebSocket.OPEN;
          this.onopen?.(new Event('open'));
        }, 0);
      }

      send() {}

      close() {
        if (this.readyState === TestWebSocket.CLOSED) return;
        this.readyState = TestWebSocket.CLOSED;
        this.onclose?.(new CloseEvent('close'));
      }
    }

    Object.defineProperty(window, 'WebSocket', {
      configurable: true,
      value: TestWebSocket
    });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const audioContext = new AudioContext();
          return audioContext.createMediaStreamDestination().stream;
        }
      }
    });
  });

  await page.goto('/live');
  await page.getByTestId('live-start-button').click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          typeof (
            window as typeof window & {
              __agentPleaseTestSocket?: {
                onmessage: ((event: MessageEvent) => void) | null;
              };
            }
          ).__agentPleaseTestSocket?.onmessage === 'function'
      )
    )
    .toBe(true);
  await page.evaluate(() => {
    const socket = (
      window as typeof window & {
        __agentPleaseTestSocket?: {
          onmessage: ((event: MessageEvent) => void) | null;
        };
      }
    ).__agentPleaseTestSocket;
    if (!socket?.onmessage) {
      throw new Error('The test relay socket is not connected.');
    }
    socket.onmessage(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'transcript',
          role: 'user',
          text: 'Plan my week'
        })
      })
    );
    socket.onmessage(
      new MessageEvent('message', {
        data: JSON.stringify({
          type: 'transcript',
          role: 'assistant',
          text: 'Here is a plan.'
        })
      })
    );
  });
  await page.getByRole('button', { name: 'End', exact: true }).click();
  await expect(page.getByTestId('live-conversation-state')).toContainText(
    'ended'
  );

  await page.goto('/conversations');
  await expect(
    page.getByRole('link', { name: /Plan my week/ })
  ).toBeVisible();
  await page.getByRole('link', { name: /Plan my week/ }).click();
  await expect(
    page.locator('.transcript li').first()
  ).toContainText('Plan my week');
  await expect(
    page.locator('.transcript li').nth(1)
  ).toContainText('Here is a plan.');

  const liveRequests: Array<{
    type?: string;
    payload?: { context?: string };
  }> = [];
  page.on('request', (request) => {
    const body = request.postData();
    if (body?.includes('live.session.requested')) {
      liveRequests.push(JSON.parse(body));
    }
  });
  await page
    .getByRole('button', { name: 'Continue conversation' })
    .click();
  await expect(page).toHaveURL(/\/live$/);
  await expect(page.locator('.context-note')).toContainText(
    'Continuing from an earlier conversation.'
  );
  await page.getByTestId('live-start-button').click();
  await expect
    .poll(
      () =>
        liveRequests.find(
          (request) => request.type === 'live.session.requested'
        )?.payload?.context
    )
    .toContain('User: Plan my week');

  await page.goto('/conversations');
  page.once('dialog', (dialog) => dialog.accept());
  await page
    .getByRole('button', { name: 'Delete Plan my week' })
    .click();
  await expect(
    page.getByRole('heading', { name: 'No conversations yet' })
  ).toBeVisible();
});