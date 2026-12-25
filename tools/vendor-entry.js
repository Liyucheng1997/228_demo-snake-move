// 打包入口：把 Three.js 与用到的扩展合成一个普通脚本，双击 index.html（file://）也能离线运行。
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

window.THREE = THREE;
window.ADDONS = { OrbitControls, CSS2DRenderer, CSS2DObject, BufferGeometryUtils, EffectComposer, RenderPass, ShaderPass, UnrealBloomPass, FullScreenQuad, GLTFExporter };
