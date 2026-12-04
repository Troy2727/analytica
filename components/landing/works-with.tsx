import { SiHtml5, SiNextdotjs, SiReact, SiSvelte, SiVuedotjs } from "react-icons/si";

/** The frameworks the FAQ names. One script tag, so any site works; these are just the familiar ones. */
const FRAMEWORKS = [
  { name: "HTML", icon: SiHtml5 },
  { name: "React", icon: SiReact },
  { name: "Next.js", icon: SiNextdotjs },
  { name: "Vue", icon: SiVuedotjs },
  { name: "Svelte", icon: SiSvelte },
];

/** A quiet row of framework logos under the hero screenshot. */
export default function WorksWith() {
  return (
    <div className="mx-auto flex max-w-5xl flex-col items-center gap-6 px-4 pb-16 pt-12">
      <p className="text-sm text-slate-400">One script tag. Works with any site, including</p>
      <ul className="flex flex-wrap items-center justify-center gap-x-10 gap-y-5">
        {FRAMEWORKS.map(({ name, icon: Icon }) => (
          <li key={name} className="flex items-center gap-2.5 text-slate-400 transition-colors hover:text-white">
            <Icon aria-hidden className="h-6 w-6" />
            <span className="text-base font-medium">{name}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
