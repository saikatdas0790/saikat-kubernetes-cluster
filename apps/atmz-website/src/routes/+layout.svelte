<script lang="ts">
	import '../../style/tailwind.css';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href="/favicon.svg" type="image/svg+xml" />
	<link rel="manifest" href="/manifest.webmanifest" />
	<meta name="color-scheme" content="light dark" />
	<meta name="theme-color" content="#fafaf9" media="(prefers-color-scheme: light)" />
	<meta name="theme-color" content="#0c0a09" media="(prefers-color-scheme: dark)" />
</svelte:head>

<a
	href="#main-content"
	class="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-stone-900 focus:px-4 focus:py-2 focus:text-white"
>
	Skip to content
</a>

<div class="flex min-h-screen flex-col bg-stone-50 text-stone-900 dark:bg-neutral-950 dark:text-stone-100">
	<header
		class="sticky top-0 z-40 border-b border-stone-900/10 bg-stone-50/85 backdrop-blur dark:border-white/10 dark:bg-neutral-950/85"
	>
		<div class="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-4 sm:px-8">
			<a href="/" class="text-lg font-black tracking-tight">
				ATMZ<span class="text-teal-700 dark:text-teal-300">.</span>
			</a>
			<nav aria-label="Main navigation" class="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm font-medium">
				<a class="hover:text-teal-700 dark:hover:text-teal-300" href="/agent-please">Agent Please</a>
				<a class="hover:text-orange-600 dark:hover:text-orange-300" href="/oleole">OleOle</a>
				<a
					class="rounded-full border border-stone-900/15 px-4 py-1.5 transition hover:bg-stone-900 hover:text-white dark:border-white/20 dark:hover:bg-white dark:hover:text-stone-900"
					href="mailto:hello@atmz.ai"
				>
					Contact
				</a>
			</nav>
		</div>
	</header>

	<main id="main-content" class="flex-1">
		{@render children()}
	</main>

	<footer class="border-t border-stone-900/10 dark:border-white/10">
		<div class="mx-auto grid w-full max-w-6xl gap-10 px-5 py-12 sm:grid-cols-3 sm:px-8">
			<div class="space-y-3">
				<p class="text-lg font-black tracking-tight">ATMZ<span class="text-teal-700 dark:text-teal-300">.</span></p>
				<p class="max-w-xs text-sm text-stone-600 dark:text-stone-400">
					An app studio building Agent Please and OleOle.
				</p>
				<a class="text-sm font-medium underline underline-offset-4" href="mailto:hello@atmz.ai">hello@atmz.ai</a>
			</div>
			<div class="space-y-3 text-sm">
				<p class="font-semibold">Agent Please</p>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://agentp.lease/">Website</a>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://agentp.lease/privacy">Privacy</a>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://agentp.lease/terms">Terms</a>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://agentp.lease/support">Support</a>
			</div>
			<div class="space-y-3 text-sm">
				<p class="font-semibold">OleOle</p>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://oleole.ai/">Website</a>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://oleole.ai/privacy/">Privacy</a>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://oleole.ai/terms/">Terms</a>
				<a class="block text-stone-600 hover:underline dark:text-stone-400" href="https://oleole.ai/support/">Support</a>
			</div>
		</div>
		<div
			class="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-3 border-t border-stone-900/10 px-5 py-6 text-xs text-stone-600 sm:px-8 dark:border-white/10 dark:text-stone-400"
		>
			<p>© 2026 ATMZ. All rights reserved.</p>
			<p>Agent Please and OleOle are products of ATMZ.</p>
		</div>
	</footer>
</div>