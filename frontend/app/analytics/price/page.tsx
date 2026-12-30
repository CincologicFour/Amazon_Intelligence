import { ComingSoon } from '../../../components/coming-soon';

export default function Page() {
  return <ComingSoon title="Price History" description="A price-over-time chart per ASIN. This needs a new backend job that saves a daily snapshot — Amazon's API only returns the current price, not history." />;
}