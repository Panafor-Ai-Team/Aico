import { useEffect, useRef, useState } from 'react';

import type {
  ActionDraft,
  ActionProvider,
  ActionTarget,
  PanabotIntegrationsBridge,
} from '../../../../apps/desktop/src/common/panabot/integrations';
import type { PanabotScope } from '../bridge';

export interface ComposerProps {
  api: Pick<PanabotIntegrationsBridge, 'actionTargets' | 'sendAction' | 'cancelAction'>;
  provider: ActionProvider;
  refresh: () => Promise<void>;
  scope: PanabotScope;
}
export function useActionComposer({ scope, provider, api, refresh }: ComposerProps) {
  const [targets, setTargets] = useState<ActionTarget[]>([]);
  const [collections, setCollections] = useState<ActionTarget[]>([]);
  const [collection, setCollection] = useState('');
  const [target, setTarget] = useState('');
  const [body, setBody] = useState('');
  const [title, setTitle] = useState('');
  const [preview, setPreview] = useState<ActionDraft>();
  const [working, setWorking] = useState(false);
  const [sending, setSending] = useState(false);
  const [listed, setListed] = useState(false);
  const [error, setError] = useState('');
  const live = useRef(false);
  const pending = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const chosen = targets.find((item) => item.id === target);
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setWorking(true);
    setError('');
    try {
      await operation();
    } catch (cause) {
      if (live.current) setError(cause instanceof Error ? cause.message : 'PANABOT_LOCAL_ERROR');
    } finally {
      pending.current = false;
      if (live.current) {
        setWorking(false);
        setSending(false);
      }
    }
  };
  const load = async (collectionId?: string) => {
    setTarget('');
    setTargets([]);
    setListed(false);
    setPreview(undefined);
    if (!collectionId) {
      setCollection('');
      setCollections([]);
    }
    const items = await api.actionTargets({ collectionId, provider, scope });
    if (!live.current) return;
    setListed(true);
    setTargets(items.filter((item) => !item.collection));
    if (items.some((item) => item.collection))
      setCollections(items.filter((item) => item.collection));
  };

  const listTargets = (collectionId?: string) =>
    run(async () => {
      setCollection(collectionId ?? '');
      await load(collectionId);
    });
  function review() {
    if (!chosen || !body.trim() || (provider === 'github' && !title.trim()) || pending.current)
      return;
    setPreview({
      body,
      id: crypto.randomUUID(),
      provider,
      targetId: chosen.id,
      title: provider === 'github' ? title : '',
    });
  }
  const submit = () =>
    run(async () => {
      if (!preview || !chosen || preview.targetId !== chosen.id) return;
      setSending(true);
      const receipt = await api.sendAction({ ...preview, scope });
      if (live.current) {
        setPreview(undefined);
        if (receipt.status === 'succeeded') {
          setBody('');
          setTitle('');
        }
      }
      await refresh();
    });
  const stop = async () => {
    if (!preview || !pending.current) return;
    try {
      await api.cancelAction({ id: preview.id, scope });
      await refresh();
    } catch {
      if (live.current) setError('PANABOT_LOCAL_ERROR');
    }
  };
  return {
    body,
    chosen,
    collection,
    collections,
    edit: () => setPreview(undefined),
    error,
    listed,
    listTargets,
    preview,
    review,
    sending,
    setBody,
    setTarget,
    setTitle,
    stop,
    submit,
    target,
    targets,
    title,
    working,
  };
}
