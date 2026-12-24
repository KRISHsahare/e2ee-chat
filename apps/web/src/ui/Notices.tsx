import { useEffect, useRef, useState } from 'react';
import type { ChatClient } from '../client/chat-client.ts';
import { type Notice, type Settings, groupIdOf } from '../client/key-store.ts';
import { APP_NAME } from './Brand.tsx';
import { Icon } from './Icon.tsx';
import { SECURITY_LINK, peerLink } from './hooks.ts';
import { leaveOnRemoval, useClosingGaps } from './notice-motion.ts';
import { describeNotice } from './texts.ts';

const LIFETIME_MS = 8000;
const MAX_SHOWN = 3;

/** What a notice opens. No chat can have the key of the security screen, because of the "#". */
const linkTo = (chat: string) => (chat === SECURITY_LINK ? SECURITY_LINK : peerLink(chat));

interface Shown {
  chat: string;
  title: string;
  text: string;
}

/**
 * Tells about new messages, requests and groups. There is no push service, so this only works while
 * the page is open. Screen readers hear about them from ChatScreen, so this is not announced again.
 */
export function Notices({ client, openChat }: { client: ChatClient; openChat: string | null }) {
  const [shown, setShown] = useState<Shown[]>([]);
  const list = useRef<HTMLUListElement>(null);
  useClosingGaps(list);
  const open = useRef(openChat);
  useEffect(() => {
    open.current = openChat;
  }, [openChat]);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const remove = (notice: Shown) => {
      setShown((all) => all.filter((other) => other !== notice));
    };
    const tell = async (notice: Notice) => {
      const settings = await client.settings();
      if (!isWanted(notice, settings)) return;
      const isSecurity = notice.kind === 'security';
      const chat = isSecurity ? SECURITY_LINK : notice.chat;
      const next = { chat, ...describeNotice(notice, settings) };
      if (!document.hasFocus() && settings.usesSystem && showInSystem(next)) return;
      const isSeen = open.current === chat && document.visibilityState === 'visible';
      if (isSeen) return;
      // News about the same chat keeps its place, so that nothing moves under the mouse.
      setShown((all) =>
        all.some((other) => other.chat === chat)
          ? all.map((other) => (other.chat === chat ? next : other))
          : [...all, next].slice(-MAX_SHOWN),
      );
      if (isSecurity) return; // Stays until the user has dealt with it.
      const timer = setTimeout(() => {
        timers.delete(timer);
        remove(next);
      }, LIFETIME_MS);
      timers.add(timer);
    };
    const stop = client.onNotice((notice) => {
      // It only informs. The message itself is saved and counted as unread.
      void tell(notice).catch(() => undefined);
    });
    return () => {
      stop();
      timers.forEach(clearTimeout);
    };
  }, [client]);

  const dismiss = (chat: string) => {
    setShown((all) => all.filter((other) => other.chat !== chat));
  };

  return (
    <ul ref={list} className="notices">
      {shown
        .filter(({ chat }) => chat !== openChat)
        .map(({ chat, title, text }) => (
          <li
            key={chat}
            ref={leaveOnRemoval}
            className={chat === SECURITY_LINK ? 'is-security' : ''}
          >
            <button
              type="button"
              className="notice-text"
              onClick={() => {
                dismiss(chat);
                location.hash = linkTo(chat);
              }}
            >
              <strong>{title}</strong>
              <span>{text}</span>
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={({ currentTarget }) => {
                focusNext(currentTarget);
                dismiss(chat);
              }}
            >
              <Icon name="close" />
              <span className="visually-hidden">Dismiss</span>
            </button>
          </li>
        ))}
    </ul>
  );
}

/** The button is about to disappear, and the keyboard should not start at the top again. */
function focusNext(button: HTMLElement) {
  const others = document.querySelectorAll<HTMLElement>('.notices > :not([inert]) > .icon-button');
  const all = [...others];
  const index = all.indexOf(button);
  (all[index + 1] ?? all[index - 1] ?? document.getElementById('conversations'))?.focus();
}

function isWanted({ kind, chat }: Notice, settings: Settings): boolean {
  if (kind === 'security') return true;
  if (kind === 'group') return settings.notifiesGroups;
  if (kind !== 'message') return settings.notifiesRequests;
  return groupIdOf(chat) === undefined ? settings.notifiesMessages : settings.notifiesGroups;
}

export const hasSystemNotices = () => 'Notification' in window;

/** Returns false if the browser does not allow it. */
function showInSystem({ chat, title, text }: Shown): boolean {
  if (!hasSystemNotices() || Notification.permission !== 'granted') return false;
  try {
    // The tag replaces an older one about the same chat.
    const notification = new Notification(title, { body: text, tag: `${APP_NAME}/${chat}` });
    notification.onclick = () => {
      window.focus();
      location.hash = linkTo(chat);
      notification.close();
    };
    return true;
  } catch {
    return false; // Phones only allow it through a service worker.
  }
}
