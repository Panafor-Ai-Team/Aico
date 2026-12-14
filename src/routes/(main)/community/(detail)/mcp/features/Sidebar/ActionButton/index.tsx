'use client';

import { useDetailContext } from '@/features/MCPPluginDetail/DetailProvider';
import { MarketMcpInstallActions } from '@/features/MCPPluginDetail/MarketMcpInstallActions';

const ActionButton = () => {
  const { deploymentOptions, haveCloudEndpoint, identifier } = useDetailContext();
  const connection = deploymentOptions?.find(
    (entry) => entry.connection?.type === 'http',
  )?.connection;
  return (
    <MarketMcpInstallActions
      haveCloudEndpoint={haveCloudEndpoint}
      identifier={identifier}
      manifestUrl={connection && 'url' in connection ? connection.url : undefined}
    />
  );
};

export default ActionButton;
