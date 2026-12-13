import { RewardCatalogItem } from './types';

export const REWARD_CATALOG: RewardCatalogItem[] = [
  {
    id: 'rew-15off',
    title: '₹150 Ride Voucher',
    description: 'Redeem 250 SafarGo Points for an instant INR 150 voucher.',
    pointsCost: 250,
    promoCode: 'PTS150',
    discountValue: 150,
  },
  {
    id: 'rew-40off',
    title: '₹350 Express Voucher',
    description: 'Redeem 550 SafarGo Points for INR 350 off any Express route.',
    pointsCost: 550,
    promoCode: 'PTS350',
    discountValue: 350,
  },
  {
    id: 'rew-vip',
    title: 'Priority Boarding + ₹600 Off',
    description: 'Redeem 900 points for INR 600 off and priority seat upgrade.',
    pointsCost: 900,
    promoCode: 'VIP600',
    discountValue: 600,
  },
];
