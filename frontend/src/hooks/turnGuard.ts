export interface TurnGuard {
  readonly chatId: string;
  bindTurnId: (turnId: string, onCancel: (turnId: string) => void) => void;
  requestStop: (onCancel: (turnId: string) => void) => void;
  ownsChat: (currentChatId: string) => boolean;
}

export function createTurnGuard(chatId: string): TurnGuard {
  let boundTurnId: string | null = null;
  let stopRequested = false;
  let cancelDispatched = false;

  const dispatchCancelIfReady = (onCancel: (turnId: string) => void) => {
    if (stopRequested && boundTurnId && !cancelDispatched) {
      cancelDispatched = true;
      onCancel(boundTurnId);
    }
  };

  return {
    chatId,
    bindTurnId(turnId: string, onCancel: (turnId: string) => void) {
      boundTurnId = turnId;
      dispatchCancelIfReady(onCancel);
    },
    requestStop(onCancel: (turnId: string) => void) {
      stopRequested = true;
      dispatchCancelIfReady(onCancel);
    },
    ownsChat(currentChatId: string) {
      return currentChatId === chatId;
    },
  };
}
