// oxlint-disable-next-line stylex-migration/no-emotion-styles -- Table renders header/body cells without semantic class hooks
import { createStaticStyles } from '@lobehub/ui';

/** Visual language shared by the organization workspace pages. */
export const orgStyles = createStaticStyles(({ css, cssVar }) => ({
  page: css`
    position: relative;
    isolation: isolate;
    overflow: auto;
    flex: 1;
    width: 100%;
    min-width: 0;
    height: 100%;
    min-height: 0;
    color: ${cssVar.colorText};
    background: ${cssVar.colorBgLayout};
    font-size: 14px;
    --org-page: ${cssVar.colorBgLayout};
    --org-tabs: ${cssVar.colorBgContainer};
    --org-selected: ${cssVar.colorFillSecondary};
    [data-theme='dark'] & {
      --org-page: #0c0c0d;
      --org-tabs: #000;
      --org-selected: #1b1b1b;
      --lobe-color-bg-container: #0d0d0d;
      --lobe-color-bg-container-secondary: #060606;
      --lobe-color-border: #202020;
      --lobe-color-border-secondary: rgb(255 255 255 / 10%);
      --lobe-color-text: #e6e6e6;
      --lobe-color-text-secondary: #b4b4b4;
      --lobe-color-text-tertiary: #8f8f8f;
      --lobe-color-link: #4cb3ff;
      --lobe-color-success: #80c933;
      --lobe-color-warning: #ffbe45;
      background: var(--org-page);
    }
    .lobe-dashboard-surface,
    .lobe-block[data-variant='outlined'] {
      border-radius: 8px;
      border-color: ${cssVar.colorBorderSecondary};
      background: ${cssVar.colorBgContainer};
    }
    .lobe-dashboard-surface__header {
      padding: 12px 16px;
      border-block-end: 1px solid ${cssVar.colorBorderSecondary};
    }
    .lobe-dashboard-surface__title {
      font-weight: 600;
      font-size: 14px;
    }
    table {
      font-variant-numeric: tabular-nums;
    }
    thead th {
      font-size: 12px;
      font-weight: 500;
      color: ${cssVar.colorTextTertiary};
    }
    tbody td {
      font-size: 13px;
    }
  `,
  column: css`
    display: flex;
    flex-direction: column;
    gap: 12px;
    width: 100%;
    max-width: 1008px;
    min-width: 0;
    margin-inline: auto;
    padding: 0 16px 64px;
    overflow-wrap: anywhere;
    box-sizing: border-box;
    @media (min-width: 900px) {
      padding-inline: 24px;
    }
    @media (min-width: 1480px) {
      &[data-wide='true'] {
        max-width: 1148px;
      }
    }
  `,
  masthead: css`
    z-index: 12;
    display: flex;
    gap: 10px;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    padding-block: 14px 2px;
    background: var(--org-page);
    @media (min-width: 1180px) {
      position: sticky;
      inset-block-start: 0;
      flex-wrap: nowrap;
      min-height: 68px;
      padding-block: 10px;
      box-sizing: border-box;
    }
  `,
  subtitle: css`
    overflow: hidden;
    margin: 2px 0 0;
    font-size: 12px;
    line-height: 1.5;
    color: ${cssVar.colorTextTertiary};
    text-overflow: ellipsis;
    white-space: nowrap;
    @media (max-width: 767px) {
      display: none;
    }
  `,
  orgName: css`
    overflow: hidden;
    max-width: 160px;
    white-space: nowrap;
    text-overflow: ellipsis;
  `,
  orgCode: css`
    overflow: hidden;
    max-width: 88px;
    padding: 2px 6px;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: ${cssVar.colorTextSecondary};
    text-overflow: ellipsis;
    white-space: nowrap;
    background: ${cssVar.colorFillTertiary};
    border-radius: 4px;
  `,
  primaryNav: css`
    position: sticky;
    z-index: 10;
    inset-block-start: 0;
    overflow-x: auto;
    width: 100%;
    padding-block: 8px 12px;
    margin-block: -8px -12px;
    background: var(--org-page);
    scrollbar-width: none;
    @media (min-width: 1180px) {
      inset-block-start: 68px;
    }
  `,
  tabGroup: css`
    display: flex;
    align-items: center;
    width: max-content;
    gap: 2px;
    padding: 4px;
    background: var(--org-tabs);
    border-radius: 8px;
    a {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 12px;
      border-radius: 6px;
      font-size: 13px;
      font-weight: 500;
      line-height: 20px;
      white-space: nowrap;
      color: ${cssVar.colorTextSecondary};
      text-decoration: none;
      &:hover {
        background: ${cssVar.colorFillTertiary};
        color: ${cssVar.colorText};
      }
      &[aria-current='page'] {
        background: var(--org-selected);
        color: ${cssVar.colorText};
      }
      &:focus-visible {
        outline: 2px solid ${cssVar.colorLink};
        outline-offset: -2px;
      }
      @media (max-width: 767px) {
        min-height: 44px;
      }
    }
  `,
  attention: css`
    @media (min-width: 960px) {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 0 24px;
    }
  `,
  cardGrid: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;

    @media (min-width: 960px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  `,
  cardLink: css`
    display: block;
    color: inherit;
    text-decoration: none;
  `,
  compactField: css`
    width: 100%;
    max-width: 260px;
  `,
  dangerCard: css`
    border-color: ${cssVar.colorErrorBorder} !important;

    background: ${cssVar.colorErrorBg} !important;
  `,
  dangerTitle: css`
    color: ${cssVar.colorError} !important;
  `,
  dateField: css`
    width: 190px;
    max-width: 100%;
  `,
  dividedList: css`
    display: flex;
    flex-direction: column;

    & > * + * {
      border-top: 1px solid ${cssVar.colorBorderSecondary};
    }
  `,
  dividedRow: css`
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    justify-content: space-between;

    padding-block: 10px;
  `,
  factGrid: css`
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  `,
  factSpanFull: css`
    grid-column: 1 / -1;
  `,
  form: css`
    display: flex;
    flex-direction: column;
    gap: 12px;

    width: 100%;
    max-width: 560px;
  `,
  formGrid: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    align-items: start;

    width: 100%;
    max-width: 640px;

    @media (min-width: 640px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  `,
  formSpanFull: css`
    grid-column: 1 / -1;
  `,
  h1: css`
    margin: 0;
    font-size: 22px;
    font-weight: 700;
    line-height: 1.3;
  `,
  h2: css`
    margin: 0;
    font-size: 15px;
    font-weight: 600;
    line-height: 1.5;
  `,
  h3: css`
    margin: 0;
    font-size: 14px;
    font-weight: 600;
    line-height: 1.5;
  `,
  iconBox: css`
    display: inline-flex;
    flex: none;
    align-items: center;
    justify-content: center;

    width: 36px;
    height: 36px;

    color: ${cssVar.colorTextSecondary};

    background: ${cssVar.colorFillSecondary};
    border-radius: 8px;
  `,
  hint: css`
    margin: 0;
    font-size: 12px;
    font-weight: 400;
    line-height: 1.7;
    color: ${cssVar.colorTextTertiary};
  `,
  kpi: css`
    font-size: 21px !important;
    font-weight: 700 !important;
    line-height: 1.3 !important;
  `,
  kpiCard: css`
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 6px;

    min-width: 0;
    padding: 20px;
    justify-content: center;
    min-height: 136px;
    font-variant-numeric: tabular-nums;
    @media (max-width: 767px) {
      padding: 12px;
      min-height: 104px;
    }

    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 8px;
  `,
  kpiCompanion: css`
    display: flex;
    gap: 4px;
    align-items: center;

    font-size: 12px;
    font-variant-numeric: tabular-nums;
    line-height: 1.5;
    color: ${cssVar.colorTextSecondary};
  `,
  kpiGrid: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;

    @media (min-width: 360px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    @media (min-width: 960px) {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }
  `,
  kpiGridAuto: css`
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 12px;
  `,
  kpiLabel: css`
    font-size: 13px;
    font-weight: 500;
    line-height: 1.4;
    color: ${cssVar.colorTextSecondary};
  `,
  kpiMeta: css`
    font-size: 12px;
    line-height: 1.5;
    color: ${cssVar.colorTextTertiary};
  `,
  kpiValue: css`
    font-size: 21px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    line-height: 1.25;
    color: ${cssVar.colorText};
  `,
  ltrIcon: css`
    &:dir(ltr) svg {
      transform: scaleX(-1);
    }
  `,
  ltrInput: css`
    &:dir(rtl) input {
      text-align: right;
    }

    &:dir(rtl) input::placeholder {
      direction: ltr;
      text-align: right;
    }
  `,
  mediumField: css`
    width: 100%;
    max-width: 360px;
  `,
  previewList: css`
    display: flex;
    flex-direction: column;

    margin: 0;
    padding-inline: 12px;

    font-size: 13px;

    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 8px;

    & > div + div {
      border-top: 1px solid ${cssVar.colorBorderSecondary};
    }
  `,
  previewRow: css`
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    align-items: center;
    justify-content: space-between;

    padding-block: 8px;
  `,
  quote: css`
    margin: 0;
    font-size: 13px;
    line-height: 1.65;
    color: ${cssVar.colorTextSecondary};
  `,
  rateBar: css`
    display: flex;
    gap: 8px;
    align-items: center;

    padding-block: 8px;
    padding-inline: 12px;

    background: ${cssVar.colorFillTertiary};
    border-radius: 8px;
  `,
  rtlIcon: css`
    &:dir(rtl) svg {
      transform: scaleX(-1);
    }
  `,
  searchField: css`
    width: 100%;
    max-width: 320px;
  `,
  stepBadge: css`
    display: inline-flex;
    align-items: center;
    justify-content: center;

    width: 24px;
    height: 24px;

    font-size: 12px;
    color: ${cssVar.colorTextSecondary};

    border: 1px solid ${cssVar.colorBorder};
    border-radius: 999px;
  `,
  surface: css`
    min-width: 0;
    overflow-wrap: anywhere;
  `,
  switchGroup: css`
    display: flex;
    flex-direction: column;
    gap: 10px;

    width: 100%;
    max-width: 440px;
  `,
  switchInline: css`
    width: fit-content;
    max-width: 100%;
  `,
  table: css`
    thead th {
      font-size: 12px !important;
      font-weight: 500 !important;
      color: ${cssVar.colorTextTertiary} !important;
      white-space: nowrap;
    }

    tbody td {
      font-size: 13px !important;
    }
  `,
  tabsBar: css`
    overflow-x: auto;
    overflow-y: hidden;
    min-width: 0;
    max-width: 100%;

    border-bottom: 1px solid ${cssVar.colorBorderSecondary};

    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  `,
  twoColGrid: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
    align-items: stretch;

    @media (min-width: 960px) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  `,
}));
