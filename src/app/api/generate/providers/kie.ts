/**
 * Kie.ai Provider for Generate API Route
 *
 * Handles image/video generation using Kie.ai API.
 * Supports standard createTask endpoint and Veo-specific endpoints.
 */

import { compressForUpload } from "@/claude-canvas/compressUpload"; // fork-only
import { GenerationInput, GenerationOutput } from "@/lib/providers/types";
import { validateMediaUrl } from "@/utils/urlValidation";

const MAX_MEDIA_SIZE = 500 * 1024 * 1024; // 500MB
const MAX_UPLOAD_SIZE = 20 * 1024 * 1024; // 20MB

/**
 * Get default required parameters for a Kie model
 * Many Kie models require specific parameters to be present even if not user-specified
 */
export function getKieModelDefaults(modelId: string): Record<string, unknown> {
  switch (modelId) {
    // GPT Image models
    case "gpt-image/1.5-text-to-image":
    case "gpt-image/1.5-image-to-image":
      return {
        aspect_ratio: "3:2",
        quality: "medium",
      };

    // GPT Image 2 — takes resolution rather than quality. aspect_ratio must be an
    // explicit ratio: with "auto" Kie rejects anything above 1K at task creation.
    case "gpt-image-2-text-to-image":
    case "gpt-image-2-image-to-image":
      return {
        aspect_ratio: "3:2",
        resolution: "1K",
      };

    // GPT Image 2.6 (Flare and Sunburst) — resolution AND quality, plus complexity.
    // 'auto' aspect is fine at every resolution on 2.6 (Kie maps it to 1:1 sizes).
    case "gpt-image-2-6/flare-text-to-image":
    case "gpt-image-2-6/flare-image-to-image":
    case "gpt-image-2-6/sunburst-text-to-image":
    case "gpt-image-2-6/sunburst-image-to-image":
      return {
        aspect_ratio: "auto",
        resolution: "1K",
        quality: "medium",
        output_format: "png",
      };

    case "kling-4-0/image":
      return {
        aspect_ratio: "auto",
        resolution: "2k",
      };

    case "minimax-h3/text-to-image":
      return {
        aspect_ratio: "auto",
        resolution: "2K",
        output_format: "png",
      };

    case "minimax-h3/image-edit":
      return {
        aspect_ratio: "auto",
        resolution: "2K",
        output_format: "png",
      };

    case "seedream/5-5-text-to-image":
      return {
        aspect_ratio: "1:1",
        size: "2K",
        output_format: "png",
      };

    case "seedream/5-5-image-to-image":
      return {
        aspect_ratio: "auto",
        size: "2K",
        output_format: "png",
      };

    case "seedream/5-flash-text-to-image":
      return {
        aspect_ratio: "1:1",
        size: "1K",
        output_format: "png",
      };

    case "seedream/5-flash-image-to-image":
      return {
        aspect_ratio: "1:1",
        size: "1K",
        output_format: "png",
      };

    case "grok-imagine-image-2-0/text-to-image":
      return {
        aspect_ratio: "1:1",
      };

    case "grok-imagine-image-2-0/image-edit":
      return {
        aspect_ratio: "auto",
      };

    case "qwen3/text-to-image":
      return {
        image_size: "16:9",
        resolution: "1K",
        output_format: "png",
      };

    case "qwen3/image-to-image":
      return {
        image_size: "16:9",
        resolution: "1K",
        output_format: "png",
      };

    case "qwen3/pro-text-to-image":
      return {
        image_size: "16:9",
        resolution: "1K",
        output_format: "png",
      };

    case "qwen3/pro-image-to-image":
      return {
        image_size: "16:9",
        resolution: "1K",
        output_format: "png",
      };

    case "kie/image-upscale":
      return {
        upscale_factor: "2",
      };

    case "topaz/image-upscale":
      return {
        upscale_factor: "2",
      };

    case "recraft/crisp-upscale":
      return {};

    // Z-Image model
    case "z-image":
      return {
        aspect_ratio: "1:1",
      };

    // Seedream models
    case "seedream/4.5-text-to-image":
    case "seedream/4.5-edit":
      return {
        aspect_ratio: "1:1",
        quality: "basic",
      };

    // Nano Banana 2 and 2.1 (Kie) — same parameters
    case "nano-banana-2":
    case "nano-banana-2-1":
    case "nano-banana-3": // fork-only
      return {
        aspect_ratio: "auto",
        resolution: "1K",
      };
    case "nano-banana-3-layer-decomposition": // fork-only
      return { aspect_ratio: "auto", resolution: "1K", num_layers: "auto" };

    // Nano Banana Pro (Kie)
    case "nano-banana-pro":
      return {
        aspect_ratio: "1:1",
        resolution: "1K",
      };

    // Flux-2 models
    case "flux-2/pro-text-to-image":
    case "flux-2/pro-image-to-image":
    case "flux-2/flex-text-to-image":
    case "flux-2/flex-image-to-image":
      return {
        aspect_ratio: "1:1",
      };

    // Imagen 4 models
    case "google/imagen4":
    case "google/imagen4-ultra":
      return {};

    case "google/imagen4-fast":
      return {
        aspect_ratio: "16:9",
        num_images: 1,
      };

    // Seedream 5.0 Lite models
    case "seedream/5-lite-text-to-image":
    case "seedream/5-lite-image-to-image":
      return {
        aspect_ratio: "1:1",
        quality: "basic",
      };

    // Wan 2.7 Image
    case "wan/2-7-image":
      return {
        resolution: "2K",
        n: 4,
      };

    // Grok Imagine image models
    case "grok-imagine/text-to-image":
      return {
        aspect_ratio: "1:1",
      };

    case "grok-imagine/image-to-image":
      return {};

    // Seedance 2.0 models
    case "bytedance/seedance-2/text-to-video":
    case "bytedance/seedance-2/image-to-video":
    case "bytedance/seedance-2-fast/text-to-video":
    case "bytedance/seedance-2-fast/image-to-video":
      return {
        aspect_ratio: "16:9",
        resolution: "720p",
        duration: 5,
        generate_audio: true,
        web_search: false,
      };

    // Grok Imagine video models
    case "grok-imagine/text-to-video":
      return {
        aspect_ratio: "2:3",
        duration: "6",
        mode: "normal",
      };

    case "grok-imagine/image-to-video":
      return {
        aspect_ratio: "2:3",
        duration: "6",
        mode: "normal",
      };

    // Kling 3.0 video models
    case "kling-3.0/video/text-to-video":
    case "kling-3.0/video/image-to-video":
      return {
        aspect_ratio: "16:9",
        duration: "5",
        mode: "pro",
      };

    // Kling 3.0 motion control
    case "kling-3.0/motion-control":
      return {
        mode: "720p",
        character_orientation: "video",
        background_source: "input_video",
      };

    // Kling 2.6 video models
    case "kling-2.6/text-to-video":
    case "kling-2.6/image-to-video":
      return {
        aspect_ratio: "16:9",
        duration: "5",
        sound: true,
      };

    // Kling 2.6 motion control
    case "kling-2.6/motion-control":
      return {
        mode: "720p",
        character_orientation: "video",
      };

    // Kling 2.5 turbo models
    case "kling/v2-5-turbo-text-to-video-pro":
    case "kling/v2-5-turbo-image-to-video-pro":
      return {
        aspect_ratio: "16:9",
        duration: "5",
        cfg_scale: 0.5,
      };

    // Wan video models
    case "wan/2-6-text-to-video":
    case "wan/2-6-image-to-video":
      return {
        duration: "5",
        resolution: "1080p",
      };

    case "wan/2-6-video-to-video":
      return {
        duration: "5",
        resolution: "1080p",
      };

    // Wan 2.7 video models
    case "wan/2-7-text-to-video":
      return {
        duration: 5,
        resolution: "1080p",
        ratio: "16:9",
      };

    case "wan/2-7-image-to-video":
      return {
        duration: 5,
        resolution: "1080p",
      };

    // fork-only: Kling 4.0, MiniMax H3, Wan 3.0 (Kie docs 30 Nov 2026)
    case "kling-4.0/keyframe-to-video":
      return { duration: 6, resolution: "720p" };
    case "minimax-h3/image-to-video":
      return { duration: 6, resolution: "768P" };
    case "wan/3-0-video":
      return { duration: 6, resolution: "720P", audio: false };
    case "happyhorse-1-1/image-to-video": // fork-only (13 Dec 2026)
      return { duration: 5, resolution: "1080p" };

    // Topaz video upscale
    case "topaz/video-upscale":
      return {
        upscale_factor: "2",
      };

    // Veo 3 models
    case "veo3/text-to-video":
    case "veo3/image-to-video":
    case "veo3-fast/text-to-video":
    case "veo3-fast/image-to-video":
      return {
        aspect_ratio: "16:9",
      };

    // ElevenLabs TTS models
    case "elevenlabs/turbo-v2.5":
    case "elevenlabs/multilingual-v2":
    case "elevenlabs/text-to-dialogue-v3":
      return {
        output_format: "mp3_44100_128",
      };

    // ElevenLabs Sound Effects
    case "elevenlabs/sound-effect-v2":
      return {
        output_format: "mp3_44100_128",
        prompt_influence: 0.3,
      };

    default:
      return {};
  }
}

/**
 * Get the correct image input parameter name for a Kie model
 */
export function getKieImageInputKey(modelId: string): string {
  // Model-specific parameter names
  if (modelId === "nano-banana-2") return "image_input";
  if (modelId === "nano-banana-2-1") return "image_input";
  if (modelId === "nano-banana-3") return "image_input"; // fork-only
  if (modelId === "nano-banana-3-layer-decomposition") return "image_url"; // fork-only
  if (modelId === "kie/image-upscale") return "image_url";
  if (modelId === "topaz/image-upscale") return "image_url";
  if (modelId === "recraft/crisp-upscale") return "image";
  if (modelId === "nano-banana-pro") return "image_input";
  if (modelId === "seedream/4.5-edit") return "image_urls";
  if (modelId === "gpt-image/1.5-image-to-image") return "input_urls";
  if (modelId === "gpt-image-2-image-to-image") return "input_urls";
  if (modelId.startsWith("gpt-image-2-6/") && modelId.endsWith("image-to-image")) return "input_urls";
  // Flux-2 I2I models use input_urls
  if (modelId === "flux-2/pro-image-to-image" || modelId === "flux-2/flex-image-to-image") return "input_urls";
  // Wan 2.7 Image uses input_urls
  if (modelId === "wan/2-7-image") return "input_urls";
  // Seedance I2V models use first_frame_url (singular)
  if (modelId === "bytedance/seedance-2/image-to-video" || modelId === "bytedance/seedance-2-fast/image-to-video") return "first_frame_url";
  // Kling 2.5 turbo I2V uses singular image_url
  if (modelId === "kling/v2-5-turbo-image-to-video-pro") return "image_url";
  // Kling 3.0 motion control uses input_urls
  if (modelId === "kling-3.0/motion-control") return "input_urls";
  // Kling 2.6 motion control uses input_urls
  if (modelId === "kling-2.6/motion-control") return "input_urls";
  // Wan 2.7 I2V uses first_frame_url (singular)
  if (modelId === "wan/2-7-image-to-video") return "first_frame_url";
  // fork-only
  if (modelId === "kling-4.0/keyframe-to-video" || modelId === "minimax-h3/image-to-video" || modelId === "wan/3-0-video") return "first_frame_url";
  // Topaz video upscale uses video_url (singular)
  if (modelId === "topaz/video-upscale") return "video_url";
  // Veo 3 models use imageUrls
  if (modelId.startsWith("veo3")) return "imageUrls";
  // Default for most models
  return "image_urls";
}


/**
 * Detect media type from binary data (magic bytes), with fallback to declared MIME type
 */
export function detectMediaType(buffer: Buffer, declaredMimeType?: string): { mimeType: string; ext: string } {
  // Check image magic bytes
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
    return { mimeType: "image/png", ext: "png" };
  }
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return { mimeType: "image/jpeg", ext: "jpg" };
  }
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
      buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50) {
    return { mimeType: "image/webp", ext: "webp" };
  }
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return { mimeType: "image/gif", ext: "gif" };
  }
  // Check video magic bytes (MP4: "ftyp" at offset 4)
  if (buffer.length > 7 && buffer[4] === 0x66 && buffer[5] === 0x74 && buffer[6] === 0x79 && buffer[7] === 0x70) {
    return { mimeType: "video/mp4", ext: "mp4" };
  }
  // Check WebM magic bytes (starts with 0x1A 0x45 0xDF 0xA3 - EBML header)
  if (buffer[0] === 0x1A && buffer[1] === 0x45 && buffer[2] === 0xDF && buffer[3] === 0xA3) {
    return { mimeType: "video/webm", ext: "webm" };
  }

  // Fall back to declared MIME type if magic bytes didn't match
  if (declaredMimeType && declaredMimeType !== "image/png") {
    const extMap: Record<string, string> = {
      "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
      "audio/mpeg": "mp3", "audio/wav": "wav", "audio/ogg": "ogg",
      "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif",
    };
    const ext = extMap[declaredMimeType] || declaredMimeType.split("/")[1] || "bin";
    return { mimeType: declaredMimeType, ext };
  }

  // Default to PNG
  return { mimeType: "image/png", ext: "png" };
}

/**
 * Upload a base64 media file (image, video, or audio) to Kie.ai and get a URL
 * Required because Kie doesn't accept base64 directly — needs hosted URLs
 * Uses base64 upload endpoint (same as official Kie client)
 */
export async function uploadMediaToKie(
  requestId: string,
  apiKey: string,
  base64Media: string
): Promise<string> {
  // Extract mime type and data from data URL
  let declaredMimeType = "image/png";
  let mediaData = base64Media;

  if (base64Media.startsWith("data:")) {
    // fork-only: split by index, not a regex. A regex over a 40 MB data URL overflows the
    // stack in the Next server ("Maximum call stack size exceeded"), as with full-size rooms.
    const marker = base64Media.indexOf(";base64,");
    if (marker > 5) {
      declaredMimeType = base64Media.slice(5, marker);
      mediaData = base64Media.slice(marker + 8);
    }
  }

  // Convert base64 to binary to detect actual type
  let binaryData: Buffer = Buffer.from(mediaData, "base64");

  // Detect actual media type from magic bytes, falling back to declared MIME type
  const detected = detectMediaType(binaryData, declaredMimeType);
  let mimeType = detected.mimeType;
  let ext = detected.ext;

  // fork-only: images are made smaller before they go out (a lossless crop can be 25 MB)
  const shrunk = await compressForUpload(binaryData, mimeType, ext);
  if (shrunk.note) {
    console.log(`[API:${requestId}] Compressed for upload: ${shrunk.note}`);
    binaryData = shrunk.buffer;
    mimeType = shrunk.mimeType;
    ext = shrunk.ext;
    mediaData = binaryData.toString("base64");
  }

  if (binaryData.length > MAX_UPLOAD_SIZE) {
    throw new Error(`[API:${requestId}] File too large to upload (${(binaryData.length / (1024 * 1024)).toFixed(1)}MB, max ${MAX_UPLOAD_SIZE / (1024 * 1024)}MB)`);
  }

  const filename = `upload_${Date.now()}.${ext}`;
  const uploadPath = mimeType.startsWith("video/") ? "videos" : mimeType.startsWith("audio/") ? "audio" : "images";

  console.log(`[API:${requestId}] Uploading media to Kie.ai: ${filename} (${(binaryData.length / 1024).toFixed(1)}KB) [declared: ${declaredMimeType}, actual: ${mimeType}, path: ${uploadPath}]`);

  // Use base64 upload endpoint (same as official Kie client)
  // Format: data:{mime_type};base64,{data}
  const dataUrl = `data:${mimeType};base64,${mediaData}`;

  // fork-only: the first uploads after an idle spell failed in ~250 ms with "fetch failed" (a pooled connection the
  // upload host had already closed), and the same upload succeeded a moment later. Retry network errors twice.
  const send = () => fetch("https://kieai.redpandaai.co/api/file-base64-upload", {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      base64Data: dataUrl,
      uploadPath,
      fileName: filename,
    }),
  });
  let response!: Response;
  for (let attempt = 1; ; attempt++) {
    try {
      response = await send();
      break;
    } catch (err) {
      const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
      console.warn(`[API:${requestId}] Upload attempt ${attempt} failed: ${(err as Error).message}${cause ? ` (${cause.code ?? cause.message})` : ""}`);
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 600 * attempt));
    }
  }

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Failed to upload image: ${response.status} - ${errorText}`);
  }

  const result = await response.json();
  console.log(`[API:${requestId}] Kie upload response:`, JSON.stringify(result).substring(0, 300));

  // Check for error in response
  if (result.code && result.code !== 200 && !result.success) {
    throw new Error(`Upload failed: ${result.msg || 'Unknown error'}`);
  }

  // Response format: { success: true, code: 200, data: { downloadUrl: "...", fileName: "...", fileSize: 123 } }
  const downloadUrl = result.data?.downloadUrl || result.downloadUrl || result.url;

  if (!downloadUrl) {
    console.error(`[API:${requestId}] Upload response has no URL:`, result);
    throw new Error(`No download URL in upload response. Response: ${JSON.stringify(result).substring(0, 200)}`);
  }

  console.log(`[API:${requestId}] Media uploaded: ${downloadUrl.substring(0, 80)}...`);
  return downloadUrl;
}

/** @deprecated Use uploadMediaToKie instead */
export const uploadImageToKie = uploadMediaToKie;

// Map internal model IDs to the API model value expected by Kie
// Seedance models use a base ID without the capability suffix
function getKieApiModelId(modelId: string): string {
  if (modelId.startsWith("bytedance/seedance-2/")) return "bytedance/seedance-2";
  if (modelId.startsWith("bytedance/seedance-2-fast/")) return "bytedance/seedance-2-fast";
  // fork-only: Kie names both Kling 3.0 variants "kling-3.0/video" (docs.kie.ai/market/kling/kling-3-0)
  if (modelId.startsWith("kling-3.0/video/")) return "kling-3.0/video";
  return modelId;
}

export function isVeoModel(modelId: string): boolean {
  return modelId.startsWith("veo3/") || modelId.startsWith("veo3-fast/");
}

export function getVeoApiModelId(modelId: string): string {
  if (modelId.startsWith("veo3-fast/")) return "veo3_fast";
  return "veo3";
}

/**
 * Submit a Kie.ai task (upload images, build params, create task).
 * Returns the taskId and whether it's a Veo model.
 */
export async function submitKieTask(
  requestId: string,
  apiKey: string,
  input: GenerationInput
): Promise<{ taskId: string; isVeo: boolean }> {
  const modelId = input.model.id;

  console.log(`[API:${requestId}] Kie.ai generation - Model: ${modelId}, Images: ${input.images?.length || 0}, Prompt: ${input.prompt.length} chars`);

  // Build the input object (all parameters go inside "input" for Kie API)
  const modelDefaults = getKieModelDefaults(modelId);
  const inputParams: Record<string, unknown> = { ...modelDefaults };

  if (input.prompt) {
    inputParams.prompt = input.prompt;
  }

  if (input.parameters) {
    Object.assign(inputParams, input.parameters);
  }

  // GPT Image 1.5 and 2 do NOT support a 'size' parameter — 2 uses resolution instead
  if (modelId.startsWith("gpt-image/1.5") || modelId.startsWith("gpt-image-2")) {
    delete inputParams.size;
  }
  // GPT Image 2 has no 'quality' parameter; drop it if a node carried it over.
  // Exact ids: "gpt-image-2-6/..." also starts with "gpt-image-2" and DOES take quality.
  if (modelId === "gpt-image-2-text-to-image" || modelId === "gpt-image-2-image-to-image") {
    delete inputParams.quality;
  }

  // Handle dynamic inputs FIRST (from schema-mapped connections) - these take priority
  const handledImageKeys = new Set<string>();

  if (input.dynamicInputs) {
    for (const [key, value] of Object.entries(input.dynamicInputs)) {
      if (value !== null && value !== undefined && value !== '') {
        if (typeof value === 'string' && value.startsWith('data:')) {
          const url = await uploadMediaToKie(requestId, apiKey, value);
          if (key === "image_url" || key === "video_url" || key === "tail_image_url" || key === "first_frame_url" || key === "last_frame_url" || key === "first_clip_url") {
            inputParams[key] = url;
          } else {
            inputParams[key] = [url];
          }
          handledImageKeys.add(key);
        } else if (Array.isArray(value)) {
          const processedArray = (
            await Promise.all(
              value.map(async (item) => {
                if (typeof item === 'string' && item.startsWith('data:')) {
                  return await uploadMediaToKie(requestId, apiKey, item);
                } else if (typeof item === 'string') {
                  return item;
                }
                return null;
              })
            )
          ).filter((item): item is string => item !== null);
          if (processedArray.length > 0) {
            if (key === "image_url" || key === "video_url" || key === "tail_image_url" || key === "first_frame_url" || key === "last_frame_url" || key === "first_clip_url") {
              inputParams[key] = processedArray[0];
            } else {
              inputParams[key] = processedArray;
            }
            handledImageKeys.add(key);
          }
        } else {
          inputParams[key] = value;
        }
      }
    }
  }

  // Handle image inputs (fallback - only if dynamicInputs didn't already handle any image key).
  // If the schema-driven dynamic inputs already placed images into specific fields
  // (e.g. reference_image_urls), don't also populate the default key — some models
  // treat these fields as mutually exclusive and reject the request.
  const imageKey = getKieImageInputKey(modelId);
  if (input.images && input.images.length > 0 && handledImageKeys.size === 0) {
    const imageUrls = await Promise.all(
      input.images.map(async (image) =>
        image.startsWith("http")
          ? image
          : await uploadMediaToKie(requestId, apiKey, image)
      )
    );

    if (imageKey === "image_url" || imageKey === "video_url" || imageKey === "first_frame_url" || imageKey === "last_frame_url" || imageKey === "first_clip_url") {
      inputParams[imageKey] = imageUrls[0];
    } else {
      inputParams[imageKey] = imageUrls;
    }
  }

  // Image upscalers take only an image: drop a prompt a node may carry
  if (modelId === "kie/image-upscale" || modelId === "topaz/image-upscale" || modelId === "recraft/crisp-upscale") {
    delete inputParams.prompt;
  }
  // Recraft's "image" is a single URL, not an array
  if (modelId === "recraft/crisp-upscale" && Array.isArray(inputParams.image)) {
    inputParams.image = inputParams.image[0];
  }

  // Veo 3 models use a different API endpoint and request format
  if (isVeoModel(modelId)) {
    const veoBody: Record<string, unknown> = {
      prompt: inputParams.prompt,
      model: getVeoApiModelId(modelId),
      aspect_ratio: inputParams.aspect_ratio || "16:9",
    };

    if (inputParams.imageUrls) {
      veoBody.imageUrls = Array.isArray(inputParams.imageUrls)
        ? inputParams.imageUrls
        : [inputParams.imageUrls];
    }

    if (inputParams.seeds !== undefined) {
      veoBody.seeds = inputParams.seeds;
    }

    const veoUrl = "https://api.kie.ai/api/v1/veo/generate";
    console.log(`[API:${requestId}] Calling Veo API: ${veoUrl}`);
    console.log(`[API:${requestId}] Veo request body:`, JSON.stringify(veoBody, null, 2));

    const createResponse = await fetch(veoUrl, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(veoBody),
    });

    if (!createResponse.ok) {
      const errorText = await createResponse.text();
      let errorDetail = errorText;
      try {
        const errorJson = JSON.parse(errorText);
        errorDetail = errorJson.message || errorJson.error || errorJson.detail || errorText;
      } catch {
        // Keep original text
      }
      if (createResponse.status === 429) {
        throw new Error(`${input.model.name}: Rate limit exceeded. Try again in a moment.`);
      }
      throw new Error(`${input.model.name}: ${errorDetail}`);
    }

    const createResult = await createResponse.json();
    if (createResult.code && createResult.code !== 200) {
      throw new Error(`${input.model.name}: ${createResult.msg || "API error"}`);
    }

    const taskId = createResult.data?.taskId || createResult.taskId;
    if (!taskId) {
      console.error(`[API:${requestId}] No taskId in Veo response:`, createResult);
      throw new Error("No task ID in Veo response");
    }

    console.log(`[API:${requestId}] Veo task created: ${taskId}`);
    return { taskId, isVeo: true };
  }

  // ElevenLabs models use "text" instead of "prompt"
  if (modelId.startsWith("elevenlabs/")) {
    if (inputParams.prompt) {
      inputParams.text = inputParams.prompt;
      delete inputParams.prompt;
    }
  }

  // fork-only: the layer count is an integer 3-6 or "auto"; the node's select sends a string
  if (modelId === "nano-banana-3-layer-decomposition" && /^\d+$/.test(String(inputParams.num_layers ?? ""))) {
    inputParams.num_layers = Number(inputParams.num_layers);
  }

  // All remaining Kie models use the standard createTask endpoint
  const apiModelId = getKieApiModelId(modelId);
  const requestBody: Record<string, unknown> = {
    model: apiModelId,
    input: inputParams,
  };

  const createUrl = "https://api.kie.ai/api/v1/jobs/createTask";

  console.log(`[API:${requestId}] Calling Kie.ai API: ${createUrl}`);
  const bodyForLogging = { ...requestBody };
  if (bodyForLogging.input && typeof bodyForLogging.input === 'object') {
    const inputForLogging = { ...(bodyForLogging.input as Record<string, unknown>) };
    if (typeof inputForLogging.prompt === 'string' && (inputForLogging.prompt as string).length > 200) {
      inputForLogging.prompt = (inputForLogging.prompt as string).substring(0, 200) + '...[truncated]';
    }
    bodyForLogging.input = inputForLogging;
  }
  console.log(`[API:${requestId}] Request body:`, JSON.stringify(bodyForLogging, null, 2));

  const createResponse = await fetch(createUrl, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(requestBody),
  });

  if (!createResponse.ok) {
    const errorText = await createResponse.text();
    let errorDetail = errorText;
    try {
      const errorJson = JSON.parse(errorText);
      errorDetail = errorJson.message || errorJson.error || errorJson.detail || errorText;
    } catch {
      // Keep original text
    }

    if (createResponse.status === 429) {
      throw new Error(`${input.model.name}: Rate limit exceeded. Try again in a moment.`);
    }

    throw new Error(`${input.model.name}: ${errorDetail}`);
  }

  const createResult = await createResponse.json();

  if (createResult.code && createResult.code !== 200) {
    const errorMsg = createResult.msg || createResult.message || "API error";
    console.error(`[API:${requestId}] Kie API error (code ${createResult.code}):`, errorMsg);
    throw new Error(`${input.model.name}: ${errorMsg}`);
  }

  const taskId = createResult.taskId || createResult.data?.taskId || createResult.id;

  if (!taskId) {
    console.error(`[API:${requestId}] No taskId in Kie response:`, createResult);
    throw new Error("No task ID in response");
  }

  console.log(`[API:${requestId}] Kie task created: ${taskId}`);
  return { taskId, isVeo: false };
}

/**
 * Check a Kie.ai task status once (no polling loop).
 * Returns the current status and data if completed.
 */
export async function checkKieTaskOnce(
  requestId: string,
  apiKey: string,
  taskId: string,
  isVeo: boolean
): Promise<{ status: "processing" | "completed" | "failed"; data?: Record<string, unknown>; error?: string; taskState?: string }> {
  if (isVeo) {
    const pollUrl = `https://api.kie.ai/api/v1/veo/record-info?taskId=${encodeURIComponent(taskId)}`;

    let response: Response;
    try {
      response = await fetch(pollUrl, {
        headers: { "Authorization": `Bearer ${apiKey}` },
      });
    } catch (err) {
      console.warn(`[API:${requestId}] Veo poll network error:`, err);
      return { status: "processing", taskState: "NETWORK_ERROR" };
    }

    if (!response.ok) {
      if (response.status === 404 || response.status === 422 || response.status === 429 || response.status >= 500) {
        return { status: "processing", taskState: `HTTP_${response.status}` };
      }
      return { status: "failed", error: `Failed to poll status: ${response.status}` };
    }

    let result: Record<string, unknown>;
    try {
      result = await response.json();
    } catch {
      return { status: "processing", taskState: "PARSE_ERROR" };
    }

    const successFlag = (result.data as Record<string, unknown> | undefined)?.successFlag ?? -1;
    console.log(`[API:${requestId}] Veo task successFlag: ${successFlag}`);

    if (successFlag === 1) {
      return { status: "completed", data: result.data as Record<string, unknown> };
    }
    if (successFlag === 2 || successFlag === 3) {
      const errorMessage = (result.data as Record<string, unknown>)?.errorMessage || "Generation failed";
      return { status: "failed", error: errorMessage as string };
    }
    return { status: "processing", taskState: `successFlag=${successFlag}` };
  }

  // Standard Kie polling
  const pollUrl = `https://api.kie.ai/api/v1/jobs/recordInfo?taskId=${encodeURIComponent(taskId)}`;

  let response: Response;
  try {
    response = await fetch(pollUrl, {
      headers: { "Authorization": `Bearer ${apiKey}` },
    });
  } catch (err) {
    console.warn(`[API:${requestId}] Kie poll network error:`, err);
    return { status: "processing", taskState: "NETWORK_ERROR" };
  }

  if (!response.ok) {
    if (response.status === 404 || response.status === 422 || response.status === 429 || response.status >= 500) {
      return { status: "processing", taskState: `HTTP_${response.status}` };
    }
    return { status: "failed", error: `Failed to poll status: ${response.status}` };
  }

  let result: Record<string, unknown>;
  try {
    result = await response.json();
  } catch {
    return { status: "processing", taskState: "PARSE_ERROR" };
  }

  // Kie API can return HTTP 200 with code != 200
  if (result.code && result.code !== 200) {
    console.log(`[API:${requestId}] Kie poll returned code ${result.code}: ${(result as Record<string, unknown>).msg || ""}`);
    return { status: "processing", taskState: `code=${result.code}` };
  }

  const data = result.data as Record<string, unknown> | undefined;
  const state = ((data?.state || result.state || result.status || "") as string).toUpperCase();

  console.log(`[API:${requestId}] Kie task state: ${state}`);

  if (state === "SUCCESS" || state === "COMPLETED") {
    return { status: "completed", data: data || result };
  }

  if (state === "FAIL" || state === "FAILED" || state === "ERROR") {
    console.error(`[API:${requestId}] Kie task failed. Full response:`, JSON.stringify(result).substring(0, 1000));
    const errorMessage = data?.failMsg || data?.errorMessage || result.error || result.message || "Generation failed";
    return { status: "failed", error: errorMessage as string };
  }

  return { status: "processing", taskState: state };
}

/** Info needed to fetch the final media result from completed poll data */
export interface KieMediaResultInput {
  pollData: Record<string, unknown>;
  isVeo: boolean;
  modelName: string;
  capabilities: string[];
}

/** fork-only: the IJG quality (1-100) a JPEG was saved at, read from its luminance table; null when not a JPEG. */
export function jpegQuality(buf: Uint8Array): number | null {
  if (buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  const std = [16,11,10,16,24,40,51,61,12,12,14,19,26,58,60,55,14,13,16,24,40,57,69,56,14,17,22,29,51,87,80,62,
    18,22,37,56,68,109,103,77,24,35,55,64,81,104,113,92,49,64,78,87,103,121,120,101,72,92,95,98,112,100,103,99];
  const stdSum = std.reduce((x, y) => x + y, 0);
  let i = 2;
  while (i + 4 < buf.length && buf[i] === 0xff) {
    while (buf[i + 1] === 0xff && i + 5 < buf.length) i++; // fill bytes before a marker (T.81 B.1.1.2)
    const marker = buf[i + 1], len = (buf[i + 2] << 8) | buf[i + 3];
    if (marker === 0xdb) {
      let j = i + 4;
      while (j < i + 2 + len) {
        const precision = buf[j] >> 4, table = buf[j] & 15, size = precision ? 2 : 1;
        if (j + 1 + 64 * size > buf.length) return null; // truncated table
        if (table === 0) {
          let sum = 0;
          for (let k = 0; k < 64; k++) sum += precision ? (buf[j + 1 + 2 * k] << 8) | buf[j + 2 + 2 * k] : buf[j + 1 + k];
          const scale = (sum / stdSum) * 100;
          return Math.max(1, Math.min(100, Math.round(scale <= 100 ? 100 - scale / 2 : 5000 / scale)));
        }
        j += 1 + 64 * size;
      }
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return null;
}

/**
 * fork-only (21 Dec 2026): a pattern we observed, not one Kie documents. Of 65 Nano Banana 3 8K results, the
 * files named after the task ID were saved at JPEG quality 99. Sixteen came back with another name; five of those
 * were saved at quality 93 and, on the same shot, held about a quarter of the fine detail, billed in full.
 * Returns a warning, or undefined. Measured on nano-banana-3 only, so other models are not checked.
 */
export function kieRouteWarning(
  model: unknown, taskId: unknown, url: string, sizeMB: number, quality: number | null, credits?: unknown,
): string | undefined {
  if (typeof model !== "string" || !model.startsWith("nano-banana-3")) return undefined;
  if (typeof taskId !== "string" || !taskId) return undefined;
  const fileName = url.split("?")[0].split("/").pop() || "";
  const billed = typeof credits === "number" ? `, billed ${credits} credits` : "";
  if (quality !== null && quality < 97) {
    return `Kie file saved at JPEG quality ${quality} (${fileName}, ${sizeMB.toFixed(1)} MB${billed}; ` +
      `the full results we measured were at 99). It may hold less detail. Check it before use.`;
  }
  if (fileName.startsWith(taskId)) return undefined;
  return `Kie file not named after its task (${fileName}, ${sizeMB.toFixed(1)} MB${billed}; task ${taskId}). ` +
    `Some files named this way held less detail (our observation, not Kie's documentation). Check it before use.`;
}

/**
 * Fetch the final media result from completed Kie poll data.
 * Extracts media URL, downloads, converts to base64.
 */
export async function fetchKieMediaResult(
  requestId: string,
  info: KieMediaResultInput
): Promise<GenerationOutput> {
  const { pollData: data, isVeo, modelName, capabilities } = info;

  if (isVeo) {
    let mediaUrl: string | null = null;
    const responseObj = data?.response as Record<string, unknown> | undefined;
    const resultUrls = (responseObj?.resultUrls || data?.resultUrls) as string[] | undefined;
    if (resultUrls && resultUrls.length > 0) {
      mediaUrl = resultUrls[0];
    }

    if (!mediaUrl) {
      console.error(`[API:${requestId}] No media URL found in Veo response:`, data);
      return { success: false, error: "No output URL in Veo response" };
    }

    const mediaUrlCheck = validateMediaUrl(mediaUrl);
    if (!mediaUrlCheck.valid) {
      return { success: false, error: `Invalid media URL: ${mediaUrlCheck.error}` };
    }

    console.log(`[API:${requestId}] Fetching Veo output from: ${mediaUrl.substring(0, 80)}...`);
    const mediaResponse = await fetch(mediaUrl);
    if (!mediaResponse.ok) {
      return { success: false, error: `Failed to fetch output: ${mediaResponse.status}` };
    }

    const mediaContentLength = parseInt(mediaResponse.headers.get("content-length") || "0", 10);
    if (mediaContentLength > MAX_MEDIA_SIZE) {
      return { success: false, error: `Media too large: ${(mediaContentLength / (1024 * 1024)).toFixed(0)}MB > 500MB limit` };
    }

    const contentType = mediaResponse.headers.get("content-type") || "video/mp4";
    const mediaArrayBuffer = await mediaResponse.arrayBuffer();
    if (mediaArrayBuffer.byteLength > MAX_MEDIA_SIZE) {
      return { success: false, error: `Media too large: ${(mediaArrayBuffer.byteLength / (1024 * 1024)).toFixed(0)}MB > 500MB limit` };
    }
    const mediaSizeMB = mediaArrayBuffer.byteLength / (1024 * 1024);

    console.log(`[API:${requestId}] Veo output: ${contentType}, ${mediaSizeMB.toFixed(2)}MB`);

    if (mediaSizeMB > 20) {
      console.log(`[API:${requestId}] SUCCESS - Returning URL for large Veo video`);
      return {
        success: true,
        outputs: [{ type: "video", data: "", url: mediaUrl }],
      };
    }

    const mediaBase64 = Buffer.from(mediaArrayBuffer).toString("base64");
    console.log(`[API:${requestId}] SUCCESS - Returning Veo video`);
    return {
      success: true,
      outputs: [{ type: "video", data: `data:${contentType};base64,${mediaBase64}`, url: mediaUrl }],
    };
  }

  // Standard Kie result extraction
  let mediaUrl: string | null = null;
  let isVideo = false;
  let isAudio = false;
  const isAudioModel = capabilities.some(c => c.includes("audio"));

  console.log(`[API:${requestId}] Kie poll result data:`, JSON.stringify(data).substring(0, 500));

  let allResultUrls: string[] = []; // fork-only: every file of a multi-image result (NB3 layers)
  if (data) {
    let resultJson = data.resultJson as Record<string, unknown> | string | undefined;

    if (typeof resultJson === 'string') {
      try {
        resultJson = JSON.parse(resultJson) as Record<string, unknown>;
      } catch {
        resultJson = undefined;
      }
    }

    const resultUrls = ((resultJson as Record<string, unknown> | undefined)?.resultUrls || data.resultUrls) as string[] | undefined;
    allResultUrls = resultUrls ?? [];

    if (resultUrls && resultUrls.length > 0) {
      mediaUrl = resultUrls[0];
      isVideo = mediaUrl.includes('.mp4') || mediaUrl.includes('.webm') || mediaUrl.includes('video');
    } else if (data.videoUrl) {
      mediaUrl = data.videoUrl as string;
      isVideo = true;
    } else if (data.video_url) {
      mediaUrl = data.video_url as string;
      isVideo = true;
    } else if (data.output && typeof data.output === 'string' && (data.output as string).includes('.mp4')) {
      mediaUrl = data.output as string;
      isVideo = true;
    } else if (data.imageUrl) {
      mediaUrl = data.imageUrl as string;
    } else if (data.image_url) {
      mediaUrl = data.image_url as string;
    } else if (data.output && typeof data.output === 'string') {
      mediaUrl = data.output as string;
    } else if (data.url) {
      mediaUrl = data.url as string;
    } else if (Array.isArray(data.images) && data.images.length > 0) {
      mediaUrl = (data.images[0] as { url?: string })?.url || data.images[0] as string;
    }
  }

  if (!mediaUrl) {
    console.error(`[API:${requestId}] No media URL found in Kie response:`, data);
    return { success: false, error: "No output URL in response" };
  }

  if (!isVideo && !isAudio && (mediaUrl.includes('.mp4') || mediaUrl.includes('.webm') || mediaUrl.includes('video'))) {
    isVideo = true;
  }
  if (!isVideo && !isAudio && (mediaUrl.includes('.mp3') || mediaUrl.includes('.wav') || mediaUrl.includes('.ogg') || mediaUrl.includes('.flac'))) {
    isAudio = true;
  }

  const mediaUrlCheck = validateMediaUrl(mediaUrl);
  if (!mediaUrlCheck.valid) {
    return { success: false, error: `Invalid media URL: ${mediaUrlCheck.error}` };
  }

  console.log(`[API:${requestId}] Fetching output from: ${mediaUrl.substring(0, 80)}...`);
  const mediaResponse = await fetch(mediaUrl);

  if (!mediaResponse.ok) {
    return { success: false, error: `Failed to fetch output: ${mediaResponse.status}` };
  }

  const mediaContentLength = parseInt(mediaResponse.headers.get("content-length") || "0", 10);
  if (mediaContentLength > MAX_MEDIA_SIZE) {
    return { success: false, error: `Media too large: ${(mediaContentLength / (1024 * 1024)).toFixed(0)}MB > 500MB limit` };
  }

  const rawContentType = mediaResponse.headers.get("content-type") || "";
  const isConcreteMedia = rawContentType.startsWith("audio/") || rawContentType.startsWith("video/") || rawContentType.startsWith("image/");
  if (rawContentType.startsWith("video/")) {
    isVideo = true;
    isAudio = false;
  } else if (rawContentType.startsWith("audio/")) {
    isAudio = true;
    isVideo = false;
  } else if (!isConcreteMedia && !isVideo && !isAudio && isAudioModel) {
    isAudio = true;
  }
  const contentType = rawContentType || (isVideo ? "video/mp4" : isAudio ? "audio/mpeg" : "image/png");

  const mediaArrayBuffer = await mediaResponse.arrayBuffer();
  if (mediaArrayBuffer.byteLength > MAX_MEDIA_SIZE) {
    return { success: false, error: `Media too large: ${(mediaArrayBuffer.byteLength / (1024 * 1024)).toFixed(0)}MB > 500MB limit` };
  }
  const mediaSizeMB = mediaArrayBuffer.byteLength / (1024 * 1024);

  console.log(`[API:${requestId}] Output: ${contentType}, ${mediaSizeMB.toFixed(2)}MB`);

  if (isAudio) {
    const audioBase64 = Buffer.from(mediaArrayBuffer).toString("base64");
    console.log(`[API:${requestId}] SUCCESS - Returning audio`);
    return {
      success: true,
      outputs: [{
        type: "audio",
        data: `data:${contentType};base64,${audioBase64}`,
        url: mediaUrl,
      }],
    };
  }

  if (isVideo && mediaSizeMB > 20) {
    console.log(`[API:${requestId}] SUCCESS - Returning URL for large video`);
    return {
      success: true,
      outputs: [{ type: "video", data: "", url: mediaUrl }],
    };
  }

  const mediaBase64 = Buffer.from(mediaArrayBuffer).toString("base64");
  console.log(`[API:${requestId}] SUCCESS - Returning ${isVideo ? "video" : "image"}`);

  const routeWarning = isVideo ? undefined : kieRouteWarning( // fork-only
    data?.model, data?.taskId, mediaUrl, mediaSizeMB, jpegQuality(new Uint8Array(mediaArrayBuffer)), data?.creditsConsumed);
  if (routeWarning) console.warn(`[API:${requestId}] ${routeWarning}`);
  const outputs: GenerationOutput["outputs"] = [
    {
      type: isVideo ? "video" : "image",
      data: `data:${contentType};base64,${mediaBase64}`,
      url: mediaUrl,
      ...(routeWarning ? { warning: routeWarning } : {}),
    },
  ];
  // fork-only: a multi-image result (NB3 layers: background + one PNG per element) keeps every file, in Kie's order
  if (!isVideo && allResultUrls.length > 1) {
    for (const extra of allResultUrls.slice(1, 8)) {
      if (!validateMediaUrl(extra).valid) continue;
      const r = await fetch(extra);
      if (!r.ok) return { success: false, error: `Failed to fetch layer: ${r.status}` };
      const type = r.headers.get("content-type") || (extra.split("?")[0].toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg");
      outputs.push({ type: "image", data: `data:${type};base64,${Buffer.from(await r.arrayBuffer()).toString("base64")}`, url: extra });
    }
  }

  return { success: true, outputs };
}
