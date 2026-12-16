import { Page } from "@/src/ui/shell";

export default function NotFound() {
  return <Page home={false}><section className="notice"><h1>This link does not open a family page</h1><p>Check that you copied the whole link. If it still does not work, ask Anchorline Capital to send it again.</p></section></Page>;
}
