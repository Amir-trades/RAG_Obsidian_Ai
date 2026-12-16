import { describe, expect, it, vi } from 'vitest';
import { createTurnGuard } from './turnGuard';

describe('createTurnGuard', () => {
  it('immediately cancels turn on meta when Stopp was clicked before meta arrived', () => {
    const onCancel = vi.fn();
    const guard = createTurnGuard('chat-1');

    guard.requestStop(onCancel);
    expect(onCancel).not.toHaveBeenCalled();

    guard.bindTurnId('turn-abc', onCancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith('turn-abc');
  });

  it('cancels immediately when Stopp is clicked after meta arrived (only once)', () => {
    const onCancel = vi.fn();
    const guard = createTurnGuard('chat-1');

    guard.bindTurnId('turn-xyz', onCancel);
    expect(onCancel).not.toHaveBeenCalled();

    guard.requestStop(onCancel);
    guard.requestStop(onCancel);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledWith('turn-xyz');
  });

  it('detects whether the UI is still viewing the originating chat', () => {
    const guard = createTurnGuard('chat-1');
    expect(guard.ownsChat('chat-1')).toBe(true);
    expect(guard.ownsChat('chat-2')).toBe(false);
  });
});
