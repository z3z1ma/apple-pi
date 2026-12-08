export default {
  extends: ["stylelint-config-recommended"],
  rules: {
    // Intentional cascade ordering and separate rules for component states/layers.
    "no-descending-specificity": null,
    "no-duplicate-selectors": null,
    // CSS anchor positioning is newer than the lint rule's value grammar.
    "declaration-property-value-no-unknown": [
      true,
      { ignoreProperties: { "position-visibility": ["anchors-visible"] } },
    ],
  },
};
