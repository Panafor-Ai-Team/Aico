// oxlint-disable-next-line stylex-migration/no-emotion-styles -- Table renders header/body cells without semantic class hooks
import { createStaticStyles } from '@lobehub/ui';

/** Visual language shared by the organization workspace pages. */
export const orgStyles = createStaticStyles(({ css, cssVar }) => ({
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
    display: flex;
    flex-direction: column;
    gap: 6px;

    min-width: 0;
    padding: 18px 20px;

    background: ${cssVar.colorBgContainer};
    border: 1px solid ${cssVar.colorBorderSecondary};
    border-radius: 12px;
  `,
  kpiCompanion: css`
    display: flex;
    gap: 4px;
    align-items: center;

    font-size: 13px;
    font-variant-numeric: tabular-nums;
    line-height: 1.5;
    color: ${cssVar.colorTextSecondary};
  `,
  kpiGrid: css`
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;

    @media (min-width: 560px) {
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
    font-size: 26px;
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
