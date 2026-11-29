import type { MermaidProps } from '@lobehub/ui';
import { Center, Mermaid } from '@lobehub/ui';

const code = `sequenceDiagram
    Alice->>John: Hello John, how are you?
    John-->>Alice: Great!
    Alice-)John: See you later!
`;

const MermaidPreview = ({ theme }: { theme?: MermaidProps['theme'] }) => {
  return (
    <Center>
      <Mermaid
        style={{ maxWidth: 480 }}
        styles={{ content: { boxSizing: 'border-box', minWidth: 0 } }}
        theme={theme}
      >
        {code}
      </Mermaid>
    </Center>
  );
};

export default MermaidPreview;
