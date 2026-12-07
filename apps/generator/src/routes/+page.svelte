<script lang="ts">
  import { onMount } from "svelte";
  import { currentLocale, detectLocale, setLocale, t } from "#lib/i18n/i18n.ts";
  import Studio from "#lib/studio/Studio.svelte";

  // The studio renders once its language is known, so nobody sees a flash of
  // English first. On the platform that is the platform's language.
  let ready = $state(false);
  onMount(async () => {
    try {
      await setLocale(await detectLocale(import.meta.env.VITE_SITE_ENV === "atomm"));
      document.documentElement.lang = currentLocale();
      document.title = t("app.title");
    } finally {
      // Whatever went wrong finding the language, show the studio: it has English built in.
      ready = true;
    }
  });
</script>

<svelte:head>
  <title>Golf Course Ornaments</title>
</svelte:head>

{#if ready}<Studio />{/if}

<style>
  :global(html, body) {
    height: 100%;
    margin: 0;
  }
</style>
