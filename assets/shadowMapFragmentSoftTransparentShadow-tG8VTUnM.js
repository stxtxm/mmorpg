import{E as e}from"./index-DiXJz1uR.js";var t=`shadowMapFragmentSoftTransparentShadow`,n=`#if SM_SOFTTRANSPARENTSHADOW==1
if ((bayerDither8(floor(((fragmentInputs.position.xy)%(8.0)))))/64.0>=uniforms.softTransparentShadowSM.x*alpha) {discard;}
#endif
`;e.IncludesShadersStoreWGSL[t]||(e.IncludesShadersStoreWGSL[t]=n);var r={name:t,shader:n};export{r as shadowMapFragmentSoftTransparentShadowWGSL};
//# sourceMappingURL=shadowMapFragmentSoftTransparentShadow-tG8VTUnM.js.map