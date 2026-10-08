import { useTranslation } from 'react-i18next';
import { Badge } from '../ui';
import { CAMPAIGN_STATUS_VARIANTS, campaignStatusLabelKey, type CampaignStatusName } from './campaignStatus';

/** 024 contracts/ui.md `campaignStatus`: a campaign's state — scheduled info, sending primary, completed success, cancelled neutral. */
export function CampaignStatusBadge({ status }: { status: CampaignStatusName }) {
  const { t } = useTranslation();
  return <Badge variant={CAMPAIGN_STATUS_VARIANTS[status]}>{t(campaignStatusLabelKey(status))}</Badge>;
}

export default CampaignStatusBadge;
