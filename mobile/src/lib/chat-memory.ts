// The KILN chat is kept in memory only, and forgotten when the person signs out.
// Kept apart from the chat's screen so signing out doesn't have to load it.

const chats = new Map<string, unknown>();
export const chatsFor = <T>(): Map<string, T> => chats as Map<string, T>;
export const forgetChats = () => chats.clear();
