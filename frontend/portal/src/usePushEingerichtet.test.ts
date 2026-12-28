import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { benachrichtigungenApi } from './benachrichtigungenApi';
import { usePushEingerichtet } from './usePushEingerichtet';

// VOE-165: Push erscheint erst, wenn der Server es eingerichtet hat (ein öffentlicher Schlüssel liegt vor).
describe('usePushEingerichtet', () => {
  afterEach(() => vi.restoreAllMocks());

  it('ist wahr, sobald der Server Push anbietet', async () => {
    vi.spyOn(benachrichtigungenApi, 'angebot').mockResolvedValue({ email: true, webpush: true, telegram: false, webhook: false });
    const { result } = renderHook(() => usePushEingerichtet());
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('ist falsch, wenn der Server Push nicht anbietet', async () => {
    vi.spyOn(benachrichtigungenApi, 'angebot').mockResolvedValue({ email: true, webpush: false, telegram: false, webhook: false });
    const { result } = renderHook(() => usePushEingerichtet());
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('ist falsch, wenn das Lesen scheitert', async () => {
    vi.spyOn(benachrichtigungenApi, 'angebot').mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePushEingerichtet());
    await waitFor(() => expect(result.current).toBe(false));
  });
});
