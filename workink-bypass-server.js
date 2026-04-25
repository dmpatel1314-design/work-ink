const express = require('express');
const axios = require('axios');
const WebSocket = require('ws');
const { JSDOM } = require('jsdom');

const app = express();
const PORT = process.env.PORT || 3000;

// Store active bypass sessions
const sessions = new Map();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Main bypass endpoint
app.get('/bypass', async (req, res) => {
  const { url } = req.query;
  
  if (!url) {
    return res.status(400).json({ error: 'URL parameter is required' });
  }

  if (!url.includes('work.ink')) {
    return res.status(400).json({ error: 'URL must be a work.ink link' });
  }

  try {
    const result = await bypassWorkink(url);
    
    if (result.success) {
      res.json({
        success: true,
        destination: result.destination,
        message: 'Link bypassed successfully'
      });
    } else {
      res.status(500).json({
        success: false,
        error: result.error || 'Failed to bypass link'
      });
    }
  } catch (error) {
    console.error('Bypass error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

// Alternative POST endpoint
app.post('/bypass', async (req, res) => {
  const { url } = req.body;
  
  if (!url) {
    return res.status(400).json({ error: 'URL is required in request body' });
  }

  if (!url.includes('work.ink')) {
    return res.status(400).json({ error: 'URL must be a work.ink link' });
  }

  try {
    const result = await bypassWorkink(url);
    
    if (result.success) {
      res.json({
        success: true,
        destination: result.destination,
        message: 'Link bypassed successfully'
      });
    } else {
      res.status(500).json({
        success: false,
        error: result.error || 'Failed to bypass link'
      });
    }
  } catch (error) {
    console.error('Bypass error:', error);
    res.status(500).json({
      success: false,
      error: error.message
    });
  }
});

async function bypassWorkink(workinkUrl) {
  const sessionId = Date.now().toString();
  
  return new Promise(async (resolve, reject) => {
    let wsConnection = null;
    let destinationFound = false;
    const timeout = 30000; // 30 second timeout
    
    const timeoutId = setTimeout(() => {
      if (!destinationFound) {
        cleanup();
        resolve({
          success: false,
          error: 'Timeout: Could not retrieve destination URL'
        });
      }
    }, timeout);
    
    function cleanup() {
      if (wsConnection) {
        wsConnection.close();
      }
      sessions.delete(sessionId);
      clearTimeout(timeoutId);
    }
    
    try {
      // Step 1: Fetch the initial page
      const response = await axios.get(workinkUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.5',
        }
      });
      
      const dom = new JSDOM(response.data);
      const document = dom.window.document;
      
      // Step 2: Extract link info from page
      const scriptTags = document.querySelectorAll('script');
      let linkInfo = null;
      
      for (const script of scriptTags) {
        const content = script.textContent;
        if (content && content.includes('linkInfo')) {
          // Try to extract linkInfo object
          const match = content.match(/linkInfo\s*[:=]\s*({[\s\S]*?});/);
          if (match) {
            try {
              linkInfo = JSON.parse(match[1]);
            } catch (e) {
              // Continue searching
            }
          }
        }
      }
      
      // Step 3: Connect to WebSocket
      const wsUrl = `wss://work.ink/_api/v2/ws`;
      wsConnection = new WebSocket(wsUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Origin': 'https://work.ink'
        }
      });
      
      wsConnection.on('open', () => {
        console.log(`[Session ${sessionId}] WebSocket connected`);
        
        // Send initial messages to bypass socials
        if (linkInfo && linkInfo.socials && linkInfo.socials.length > 0) {
          linkInfo.socials.forEach((social, index) => {
            setTimeout(() => {
              for (let i = 0; i < 3; i++) {
                wsConnection.send(JSON.stringify({
                  type: 'c_social_started',
                  data: { url: social.url }
                }));
              }
            }, index * 500);
          });
        }
        
        // Skip monetizations
        setTimeout(() => {
          wsConnection.send(JSON.stringify({
            type: 'c_offers_skipped',
            data: {}
          }));
        }, 2000);
      });
      
      wsConnection.on('message', (data) => {
        try {
          const message = JSON.parse(data.toString());
          console.log(`[Session ${sessionId}] WS Message:`, message.type);
          
          // Look for destination URL in various message formats
          const destination = message?.url || 
                            message?.data?.url || 
                            message?.destination || 
                            message?.data?.destination ||
                            message?.data?.link?.destination;
          
          if (destination && !destinationFound) {
            destinationFound = true;
            console.log(`[Session ${sessionId}] Destination found:`, destination);
            cleanup();
            resolve({
              success: true,
              destination: destination
            });
          }
        } catch (error) {
          console.error(`[Session ${sessionId}] Error parsing WebSocket message:`, error);
        }
      });
      
      wsConnection.on('error', (error) => {
        console.error(`[Session ${sessionId}] WebSocket error:`, error);
        if (!destinationFound) {
          cleanup();
          resolve({
            success: false,
            error: 'WebSocket connection error'
          });
        }
      });
      
      wsConnection.on('close', () => {
        console.log(`[Session ${sessionId}] WebSocket closed`);
        if (!destinationFound) {
          cleanup();
          resolve({
            success: false,
            error: 'WebSocket closed before destination was found'
          });
        }
      });
      
      // Store session
      sessions.set(sessionId, {
        ws: wsConnection,
        url: workinkUrl,
        timestamp: Date.now()
      });
      
    } catch (error) {
      cleanup();
      console.error(`[Session ${sessionId}] Error:`, error);
      resolve({
        success: false,
        error: error.message
      });
    }
  });
}

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    activeSessions: sessions.size,
    uptime: process.uptime()
  });
});

// Root endpoint with usage info
app.get('/', (req, res) => {
  res.json({
    name: 'Work.ink Bypass API',
    version: '1.0.0',
    endpoints: {
      'GET /bypass?url=<workink_url>': 'Bypass a work.ink link and get the destination',
      'POST /bypass': 'Bypass a work.ink link (JSON body with url field)',
      'GET /health': 'Check server health'
    },
    usage: {
      example: '/bypass?url=https://work.ink/xxxxx'
    }
  });
});

// Cleanup old sessions periodically
setInterval(() => {
  const now = Date.now();
  const maxAge = 60000; // 1 minute
  
  for (const [sessionId, session] of sessions.entries()) {
    if (now - session.timestamp > maxAge) {
      if (session.ws) {
        session.ws.close();
      }
      sessions.delete(sessionId);
      console.log(`Cleaned up old session: ${sessionId}`);
    }
  }
}, 30000);

app.listen(PORT, () => {
  console.log(`Work.ink Bypass Server running on port ${PORT}`);
  console.log(`Usage: http://localhost:${PORT}/bypass?url=<workink_url>`);
});
