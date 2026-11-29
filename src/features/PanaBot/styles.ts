import { createStaticStyles, cssVar } from 'antd-style';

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
    padding: clamp(16px, 3vw, 40px);

    color: ${cssVar.colorText};

    background: ${cssVar.colorBgContainer};
  `,
  body: css`
    width: 100%;
    max-width: 1080px;
    margin-inline: auto;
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
    grid-template-columns: minmax(160px, 1fr) minmax(0, 3fr);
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
