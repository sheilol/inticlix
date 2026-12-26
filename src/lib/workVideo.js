export const maxWorkVideoBytes = 100 * 1024 * 1024
export const workVideoTypes = ['video/mp4', 'video/webm', 'video/quicktime']

export function getVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.preload = 'metadata'
    video.onloadedmetadata = () => {
      URL.revokeObjectURL(url)
      resolve(video.duration)
    }
    video.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Could not read video duration.'))
    }
    video.src = url
  })
}

export async function validateWorkVideo(file) {
  if (!workVideoTypes.includes(file.type)) throw new Error('workVideoTypeError')
  if (file.size > maxWorkVideoBytes) throw new Error('workVideoSizeError')
  const duration = await getVideoDuration(file)
  if (!Number.isFinite(duration) || duration > 60) throw new Error('workVideoDurationError')
}
