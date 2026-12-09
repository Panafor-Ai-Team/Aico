/**
 * Stage 1 Compatibility Shim #2:
 * `@lobehub/ui` v6 folded `@lobehub/ui/base-ui` primitives directly onto the root
 * `@lobehub/ui` export and preserved `Button`'s deprecated `type` / `ghost` props.
 * Standalone Aico/PanaBot modules keep importing `@lobehub/ui/base-ui` cleanly until Stage 2.
 */
export * from '@lobehub/ui';
