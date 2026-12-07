import type { PluginPageProps } from "@/muninn/types";
import PeoplePage from "./people";
import PersonPage from "./person";

// /people lists everyone; /people/<key> shows one person.
export const title = "People · Muninn";

export default function People(props: PluginPageProps) {
  return props.path.length ? PersonPage(props) : PeoplePage(props);
}
