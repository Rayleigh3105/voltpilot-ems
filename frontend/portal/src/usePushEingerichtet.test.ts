import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { benachrichtigungenApi } from './benachrichtigungenApi';
import { usePushEingerichtet } from './usePushEingerichtet';

// VOE-165: Push erscheint erst, wenn der Server es eingerichtet hat (ein öffentlicher Schlüssel liegt vor).
describe('usePushEingerichtet', () => {
  afterEach(() => vi.restoreAllMocks());

  it('ist wahr, sobald der Server einen Schlüssel nennt', async () => {
    vi.spyOn(benachrichtigungenApi, 'pushOeffentlicherSchluessel').mockResolvedValue('BEl62iUYgUivxIkv69yViEuiBIa40HI0');
    const { result } = renderHook(() => usePushEingerichtet());
    expect(result.current).toBeNull();
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('ist falsch ohne Schlüssel', async () => {
    vi.spyOn(benachrichtigungenApi, 'pushOeffentlicherSchluessel').mockResolvedValue('');
    const { result } = renderHook(() => usePushEingerichtet());
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('ist falsch, wenn das Lesen scheitert', async () => {
    vi.spyOn(benachrichtigungenApi, 'pushOeffentlicherSchluessel').mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePushEingerichtet());
    await waitFor(() => expect(result.current).toBe(false));
  });
});
