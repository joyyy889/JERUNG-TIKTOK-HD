import { normalizeLid } from './store.mjs';

export function whatsappReviewHandler({store, publicOrigin}) {
  const origin = new URL(publicOrigin).origin;
  return async function handleReview(socket, message) {
    const content = message.message?.ephemeralMessage?.message || message.message;
    const text = content?.conversation || content?.extendedTextMessage?.text;
    if (typeof text !== 'string' || text.trim().toLowerCase() !== '!review') return false;

    const {remoteJid: chat, remoteJidAlt: alternate, fromMe} = message.key || {};
    if (fromMe || !chat || !/@(?:lid|s\.whatsapp\.net)$/.test(chat)) return true;
    // Baileys' authenticated direct-chat LID or its PN-to-LID alternate.
    const identity = normalizeLid(chat) || normalizeLid(alternate);
    if (!identity) return true;
    const token = await store.issueWhatsAppToken(identity, message.pushName);
    if (token) await socket.sendMessage(chat, {text: origin + '/#ws-review=' + token, linkPreview: null});
    return true;
  };
}
