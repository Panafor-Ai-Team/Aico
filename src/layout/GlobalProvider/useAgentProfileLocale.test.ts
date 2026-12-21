import { starterAgents } from '@lobechat/builtin-agents/starters';
import { act, renderHook } from '@testing-library/react';
import { createInstance } from 'i18next';
import { createElement, type PropsWithChildren } from 'react';
import { I18nextProvider, useTranslation } from 'react-i18next';
import { expect, it, vi } from 'vitest';

import en from '@/../locales/en-US/chat.json';
import fa from '@/../locales/fa-IR/chat.json';
import fr from '@/../locales/fr-FR/chat.json';
import { useAgentStore } from '@/store/agent';
import { agentSelectors } from '@/store/agent/selectors';
import { useHomeStore } from '@/store/home';
import { homeAgentListSelectors } from '@/store/home/selectors';

import { useAgentProfileLocale } from './useAgentProfileLocale';

vi.unmock('react-i18next');

it('switches the open chat and cached agent list together without changing the profile', async () => {
  const instance = createInstance();
  await instance.init({
    keySeparator: false,
    lng: 'en-US',
    resources: { 'en-US': { chat: en }, 'fa-IR': { chat: fa }, 'fr-FR': { chat: fr } },
  });
  const { avatar, description, title } = starterAgents.find(
    (item) => item.title === 'Software Architect',
  )!;
  const profile = { avatar, description, title };
  const inbox = { slug: 'inbox', title: 'Pana AI' };
  useAgentStore.setState({ activeAgentId: 'a', agentMap: { a: profile, main: inbox } });
  useHomeStore.setState({
    ungroupedAgents: [
      { ...profile, id: 'a', pinned: false, type: 'agent', updatedAt: new Date() },
      { ...inbox, id: 'main', pinned: false, type: 'agent', updatedAt: new Date() },
    ],
  });

  const { result } = renderHook(
    () => {
      const { i18n, t } = useTranslation('chat');
      useAgentProfileLocale(i18n.language);
      const chat = useAgentStore(agentSelectors.getAgentMetaById('a'));
      return {
        chat,
        main: useAgentStore(agentSelectors.getAgentMetaById('main')),
        mainRow: useHomeStore(homeAgentListSelectors.getAgentById('main')),
        greeting: t('agentDefaultMessageWithSystemRole', { name: chat.title }),
        list: useHomeStore(homeAgentListSelectors.getAgentById('a')),
      };
    },
    {
      wrapper: ({ children }: PropsWithChildren) =>
        createElement(I18nextProvider, { i18n: instance }, children),
    },
  );
  expect(result.current.chat).toMatchObject(profile);
  await act(async () => {
    await instance.changeLanguage('fa-IR');
  });
  expect(result.current.main).toMatchObject({ title: 'پانایار', description: fa['inbox.desc'] });
  expect(result.current.mainRow?.title).toBe('پانایار');
  expect(result.current.chat.title).toBe('معمار نرم‌افزار');
  expect(result.current.chat.description).toMatch(/^با طراحی/);
  expect(result.current.greeting).toContain('سلام، من **معمار نرم‌افزار** هستم');
  expect(result.current.list).toMatchObject({
    title: result.current.chat.title,
    description: result.current.chat.description,
  });
  expect(useAgentStore.getState().agentMap.a).toEqual(profile);
  await act(async () => {
    await instance.changeLanguage('en-US');
  });
  expect(result.current.chat).toMatchObject(profile);
  expect(result.current.list).toMatchObject(profile);
  expect(result.current.greeting).toContain('Hi, I’m **Software Architect**');
  expect(result.current.main.title).toBe('Pana Help');
  expect(result.current.mainRow?.title).toBe('Pana Help');
  await act(async () => {
    await instance.changeLanguage('fr-FR');
  });
  expect(result.current.mainRow?.description).toBe(fr['inbox.desc']);
  expect(result.current.main.description).toBe(fr['inbox.desc']);
  expect(useAgentStore.getState().agentMap.main).toEqual(inbox);
});
