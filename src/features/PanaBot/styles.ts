import { createStaticStyles, cssVar } from '@lobehub/ui';

export const styles = createStaticStyles(({ css }) => ({
  guest: css`
    width: 100%;
    block-size: clamp(260px, 48vh, 680px);
    border: 1px solid ${cssVar.colorBorderSecondary};
    background: ${cssVar.colorBgContainer};
  `,
  shell: css`
    overflow: auto;

    width: 100%;
    height: 100%;
    padding: 0;

    color: ${cssVar.colorText};

    background: ${cssVar.colorBgContainer};
  `,
  body: css`
    width: 100%;
    height: 100%;
    margin-inline: auto;
  `,
  toolbar: css`
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;

    min-block-size: 38px;
    padding-inline: 12px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
  toolbarTitle: css`
    margin: 0;
    font-size: ${cssVar.fontSize};
    font-weight: 600;
  `,
  consentPanel: css`
    align-self: center;

    width: min(100%, 520px);
    margin-block: auto;
    padding: 24px;

    line-height: 1.75;
  `,
  consentHint: css`
    margin: 0;
    font-size: ${cssVar.fontSizeSM};
    color: ${cssVar.colorTextSecondary};
  `,
  embeddedLayout: css`
    flex: 1;
    min-block-size: 0;
  `,
  computerBanner: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: center;
    justify-content: space-between;

    min-block-size: 38px;
    padding-block: 6px;
    padding-inline: 16px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorBgElevated};
  `,
  computerBannerInfo: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;

    min-inline-size: 0;

    font-size: ${cssVar.fontSizeSM};
    color: ${cssVar.colorText};
  `,
  computerLiveDot: css`
    flex: none;

    inline-size: 7px;
    block-size: 7px;
    border-radius: 999px;

    background: ${cssVar.colorError};
    box-shadow: 0 0 8px color-mix(in srgb, ${cssVar.colorError} 65%, transparent);
  `,
  computerLabel: css`
    font-weight: 500;
  `,
  computerSeparator: css`
    user-select: none;
    color: ${cssVar.colorTextQuaternary};
  `,
  computerAgentName: css`
    font-weight: 600;
    color: ${cssVar.colorText};
  `,
  computerShortcut: css`
    margin-inline-start: 4px;
    padding-block: 2px;
    padding-inline: 6px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 4px;

    font-family: ${cssVar.fontFamilyCode};
    font-size: 11px;
    line-height: 1.2;
    color: ${cssVar.colorTextSecondary};

    background: ${cssVar.colorFillQuaternary};
  `,
  alertBanner: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px 12px;
    align-items: center;
    justify-content: space-between;

    padding-block: 8px;
    padding-inline: 16px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};

    background: ${cssVar.colorErrorBg};
  `,
  workspaceStack: css`
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    flex: 1;
    min-height: 0;

    > * {
      grid-area: 1 / 1;
    }
  `,
  frameSlot: css`
    position: relative;
    min-block-size: 0;

    &[inert] {
      visibility: hidden;
    }

    > [data-panabot-workspace-status] {
      position: absolute;
      z-index: 1;
      inset: 0;
    }
  `,
  embeddedFrame: css`
    display: block;

    width: 100%;
    height: 100%;
    min-height: 0;
    border: 0;

    background: ${cssVar.colorBgContainer};

    &[data-panabot-loading] {
      opacity: 0;
    }
  `,
  workspaceStatus: css`
    display: flex;
    flex: 1;
    flex-direction: column;

    min-block-size: 0;

    background: ${cssVar.colorBgContainer};

    > header {
      flex: none;
      min-block-size: 48px;
    }

    @media (prefers-reduced-motion: reduce) {
      svg * {
        animation: none;
      }
    }
  `,
  workspaceStatusBody: css`
    display: grid;
    flex: 1;
    gap: 8px;
    place-content: center;
    justify-items: center;

    padding: 16px;

    text-align: center;
    overflow-wrap: anywhere;
  `,
  auxiliaryPanel: css`
    overflow: auto;
    display: flex;
    flex-direction: column;
    gap: 12px;
    align-items: stretch;

    padding: 12px;

    > button:first-child {
      align-self: flex-start;
    }
  `,
  workspaceLayout: css`
    display: grid;
    grid-template-columns: minmax(124px, 155px) minmax(0, 1fr);
    gap: 16px;
    align-items: start;

    @media (width <= 900px) {
      grid-template-columns: minmax(0, 1fr);
    }
  `,
  workspaceRail: css`
    min-width: 0;
  `,
  navigationItems: css`
    width: 100%;

    @media (width <= 900px) {
      overflow: auto;
      flex-direction: row;
    }
  `,
  navigationItem: css`
    justify-content: flex-start;
    min-inline-size: max-content;
    text-align: start;
  `,
  workspaceContent: css`
    min-width: 0;
  `,
  botRail: css`
    min-width: 0;
    padding-inline-end: 12px;
    border-inline-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
  threadList: css`
    margin-block-start: 8px;
    padding-block-start: 12px;
    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  conversation: css`
    width: 100%;
    min-width: 0;
    margin-inline: auto;
  `,
  inspectorColumns: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(240px, 0.75fr);
    gap: 18px;
    align-items: start;

    @media (width <= 1120px) {
      grid-template-columns: minmax(0, 1fr);
    }
  `,
  inspector: css`
    min-width: 0;
    padding-inline-start: 12px;
    border-inline-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  inspectorHeader: css`
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  `,
  fileList: css`
    overflow: auto;

    max-block-size: 240px;
    margin: 0;
    padding: 0;

    list-style: none;
  `,
  queueRow: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(70px, auto) minmax(90px, auto);
    gap: 8px;
    align-items: center;

    border-block-start: 1px solid ${cssVar.colorBorderSecondary};
  `,
  contactTable: css`
    overflow: auto;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    table {
      border-collapse: collapse;
      width: 100%;
      text-align: start;
    }

    th,
    td {
      padding-block: 8px;
      padding-inline: 12px;
      border-block-end: 1px solid ${cssVar.colorBorderSecondary};
      text-align: start;
    }
  `,
  workflowCanvas: css`
    overflow: auto;
    display: flex;
    gap: 28px;

    margin: 0;
    padding: 20px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    list-style: none;

    background: ${cssVar.colorFillQuaternary};
  `,
  workflowNode: css`
    position: relative;

    display: grid;
    flex: 0 0 220px;
    gap: 8px;
    align-content: start;

    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};

    background: ${cssVar.colorBgContainer};

    & + &::before {
      content: '';

      position: absolute;
      inset-block-start: 50%;
      inset-inline-end: 100%;

      inline-size: 28px;
      border-block-start: 1px solid ${cssVar.colorTextQuaternary};
    }
  `,
  catalogGrid: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr));
    gap: 10px;
  `,
  catalogCard: css`
    min-width: 0;
    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorBgContainer};
  `,
  filePreview: css`
    padding: 8px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadius};
  `,
  previewText: css`
    overflow: auto;

    max-block-size: 230px;
    margin-block: 0 8px;
    margin-inline: 0;

    overflow-wrap: anywhere;
    white-space: pre-wrap;
  `,
  conversationHeader: css`
    padding-block-end: 12px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
  conversationPane: css`
    min-width: 0;
    block-size: max(390px, calc(100dvh - 324px));
  `,
  historyList: css`
    scrollbar-gutter: stable;

    overflow: auto;
    flex: 1 1 auto;

    min-block-size: 100px;
    padding-inline-end: 4px;
  `,
  conversationTurn: css`
    min-width: 0;
    padding-block: 12px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
  userMessage: css`
    align-self: flex-end;

    max-width: min(88%, 640px);
    margin: 0;
    padding-block: 10px;
    padding-inline: 14px;
    border-radius: ${cssVar.borderRadiusLG};

    overflow-wrap: anywhere;
    white-space: pre-wrap;

    background: ${cssVar.colorFillTertiary};
  `,
  botMessage: css`
    margin: 0;
    line-height: 1.65;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  `,
  composer: css`
    flex: none;

    padding: 12px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorBgContainer};
  `,
  heading: css`
    margin: 0;
    font-size: ${cssVar.fontSizeHeading3};
    font-weight: ${cssVar.fontWeightStrong};
  `,
  subtitle: css`
    margin: 0;
    font-size: ${cssVar.fontSizeLG};
    font-weight: ${cssVar.fontWeightStrong};
  `,
  row: css`
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  `,
  field: css`
    display: flex;
    flex-direction: column;
    gap: 4px;

    min-width: 0;

    font-weight: 500;
  `,
  skillPreview: css`
    overflow: hidden;
    color: ${cssVar.colorTextSecondary};
    text-overflow: ellipsis;
    white-space: nowrap;
  `,
  prompt: css`
    margin: 0;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
  `,
  panel: css`
    min-width: 0;
    padding: 16px;
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: ${cssVar.borderRadiusLG};

    background: ${cssVar.colorBgContainer};
  `,
  columns: css`
    display: grid;
    grid-template-columns: minmax(170px, 230px) minmax(0, 1fr);
    gap: 24px;
    align-items: start;

    @media (width <= 700px) {
      grid-template-columns: minmax(0, 1fr);
    }
  `,
  bot: css`
    overflow: hidden;
    justify-content: flex-start;

    width: 100%;

    text-align: start;
    text-overflow: ellipsis;
  `,
  section: css`
    min-width: 0;
    padding-block: 12px;
    border-block-end: 1px solid ${cssVar.colorBorderSecondary};
  `,
}));
