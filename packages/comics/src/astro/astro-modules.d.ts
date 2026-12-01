// Lets this package's TypeScript import .astro files for typechecking; the
// site's Astro build compiles them.
declare module "*.astro" {
	const component: (props: Record<string, unknown>) => unknown;
	export default component;
}
