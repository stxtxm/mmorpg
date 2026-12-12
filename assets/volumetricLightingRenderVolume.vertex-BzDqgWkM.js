import{G as e,K as t,Rt as n,U as r,W as i}from"./index-CJJxbbpw.js";var a=`volumetricLightingRenderVolumeVertexShader`,o=`#include<__decl__sceneVertex>
#include<__decl__meshVertex>
attribute vec3 position;varying vec4 vWorldPos;void main(void) {vec4 worldPos=world*vec4(position,1.0);vWorldPos=worldPos;gl_Position=viewProjection*worldPos;}
`;n.ShadersStore[a]||(n.ShadersStore[a]=o);var s=[t,i,e,r];for(let e of s)n.IncludesShadersStore[e.name]||(n.IncludesShadersStore[e.name]=e.shader);var c={name:a,shader:o};export{c as volumetricLightingRenderVolumeVertexShader};
//# sourceMappingURL=volumetricLightingRenderVolume.vertex-BzDqgWkM.js.map