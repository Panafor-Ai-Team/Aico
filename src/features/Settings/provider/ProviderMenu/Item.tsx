import { BRANDING_NAME, BRANDING_PROVIDER } from '@lobechat/business-const';
import { Badge, Center } from '@lobehub/ui';
import { memo, useMemo } from 'react';
import { useLocation } from 'react-router';

import { isBrandedOpenRouterProvider } from '@/components/Branding/brandedModelId';
import { isBrandedProviderRouteSegment } from '@/components/Branding/brandedProviderRoute';
import { ProviderLogo } from '@/components/ProviderLogo';
import NavItem from '@/features/NavPanel/components/NavItem';
import { type AiProviderListItem } from '@/types/aiProvider';

interface ProviderItemProps extends AiProviderListItem {
  onClick: (id: string) => void;
}

const ProviderItem = memo<ProviderItemProps>(
  ({ id, name, source, enabled, logo, onClick = () => {} }) => {
    const location = useLocation();

    // Extract providerId from pathname: /settings/provider/xxx -> xxx
    const activeKey = useMemo(() => {
      const pathParts = location.pathname.split('/');
      // pathname is like /settings/provider/all or /settings/provider/openai
      if (pathParts.length >= 4 && pathParts[2] === 'provider') {
        return pathParts[3];
      }
      return null;
    }, [location.pathname]);

    const providerIcon = <ProviderLogo id={id} logo={logo} name={name} source={source} />;
    const isBranded = id === BRANDING_PROVIDER || isBrandedOpenRouterProvider(id);

    return (
      <NavItem
        // The branded slot's URL carries the product slug, not its stored id, so
        // a plain `activeKey === id` would leave the menu item unhighlighted.
        active={activeKey === id || (isBranded && isBrandedProviderRouteSegment(activeKey))}
        icon={() => providerIcon}
        title={isBranded ? BRANDING_NAME : name}
        extra={
          enabled ? (
            <Center width={24}>
              <Badge status="success" />
            </Center>
          ) : undefined
        }
        onClick={() => {
          onClick(id);
        }}
      />
    );
  },
);
export default ProviderItem;
